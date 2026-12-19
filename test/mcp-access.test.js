import test from 'node:test';
import assert from 'node:assert/strict';

import { onRequestGet, onRequestPost } from '../functions/api/admin/mcp-access.js';
import { verifyPassword } from '../functions/api/admin/_auth.js';

// Banco falso: guarda o que foi escrito, para conferirmos o hash gravado.
function fakeDb({ usuario = null, respostas = {} } = {}) {
  const executed = [];
  const db = {
    executed,
    prepare(sql) {
      const statement = {
        sql,
        bind(...args) { statement.args = args; return statement; },
        async first() {
          executed.push({ sql, args: statement.args });
          if (sql.includes('FROM admin_sessions')) return respostas.sessao ?? null;
          if (sql.includes('FROM admin_users')) return usuario;
          return null;
        },
        async all() { executed.push({ sql, args: statement.args }); return { results: [] }; },
        async run() { executed.push({ sql, args: statement.args }); return { success: true }; },
      };
      return statement;
    },
  };
  return db;
}

const COOKIE = { Cookie: 'mc_admin_session=token-qualquer' };

function pedido(metodo, corpo, headers = COOKIE) {
  const texto = corpo === undefined ? undefined : JSON.stringify(corpo);
  return new Request('https://links.maninhocriativos.com.br/api/admin/mcp-access', {
    method: metodo,
    headers: { ...headers, ...(texto ? { 'Content-Type': 'application/json' } : {}) },
    body: texto,
  });
}

const sessaoDoDono = { id: 1, user_id: null, name: null, email: null, role: null, status: null };
const ambiente = (extra = {}) => ({ ADMIN_EMAIL: 'dono@maninho.test', ...extra });

test('sem sessao ninguem configura o assistente', async () => {
  const env = { ...ambiente(), DB: fakeDb({ respostas: { sessao: null } }) };
  const resposta = await onRequestPost({ request: pedido('POST', { senha: 'x'.repeat(12), senha_confirmacao: 'x'.repeat(12) }, {}), env });
  assert.equal(resposta.status, 401);
  assert.equal(env.DB.executed.filter(e => /INSERT INTO admin_users|UPDATE admin_users/.test(e.sql)).length, 0);
});

test('perfil sem permissao e recusado', async () => {
  const sessao = { id: 2, user_id: 9, name: 'Editor', email: 'editor@maninho.test', role: 'editor', status: 'active' };
  const env = { ...ambiente(), DB: fakeDb({ respostas: { sessao } }) };
  const resposta = await onRequestPost({ request: pedido('POST', { senha: 'x'.repeat(12), senha_confirmacao: 'x'.repeat(12) }), env });
  assert.equal(resposta.status, 403);
});

test('senha curta e recusada', async () => {
  const env = { ...ambiente(), DB: fakeDb({ respostas: { sessao: sessaoDoDono } }) };
  const resposta = await onRequestPost({ request: pedido('POST', { senha: 'curta', senha_confirmacao: 'curta' }), env });
  assert.equal(resposta.status, 400);
  assert.match((await resposta.json()).error, /pelo menos 10/);
});

test('senhas diferentes sao recusadas', async () => {
  const env = { ...ambiente(), DB: fakeDb({ respostas: { sessao: sessaoDoDono } }) };
  const resposta = await onRequestPost({ request: pedido('POST', { senha: 'senhaboa123', senha_confirmacao: 'senhaboa124' }), env });
  assert.equal(resposta.status, 400);
  assert.match((await resposta.json()).error, /não são iguais/);
});

test('o dono grava a senha como hash PBKDF2, nunca em texto', async () => {
  const env = { ...ambiente(), DB: fakeDb({ respostas: { sessao: sessaoDoDono } }) };
  const senha = 'minha-senha-forte-2026';
  const resposta = await onRequestPost({ request: pedido('POST', { senha, senha_confirmacao: senha }), env });
  assert.equal(resposta.status, 200);

  const insercao = env.DB.executed.find(e => e.sql.includes('INSERT INTO admin_users'));
  assert.ok(insercao, 'deveria criar a conta de administrador');
  const [, email, hash] = insercao.args;
  assert.equal(email, 'dono@maninho.test');
  assert.ok(hash.startsWith('pbkdf2$'), 'a senha precisa ir como hash');
  assert.ok(!JSON.stringify(env.DB.executed).includes(senha), 'a senha em texto não pode chegar ao banco');
  assert.equal(await verifyPassword(senha, hash), true);
  assert.equal(await verifyPassword('outra-coisa', hash), false);
});

test('trocar a senha derruba o acesso anterior do assistente', async () => {
  const env = {
    ...ambiente(),
    DB: fakeDb({ usuario: { id: 5 }, respostas: { sessao: sessaoDoDono } }),
  };
  const senha = 'outra-senha-boa-2026';
  await onRequestPost({ request: pedido('POST', { senha, senha_confirmacao: senha }), env });
  const sql = env.DB.executed.map(e => e.sql).join('\n');
  assert.match(sql, /UPDATE admin_users SET password_hash/);
  assert.match(sql, /UPDATE mcp_oauth_tokens SET revoked_at/);
  assert.match(sql, /DELETE FROM mcp_sessions/);
  assert.match(sql, /INSERT INTO mcp_audit/);
});

test('o GET informa o estado sem vazar senha', async () => {
  const env = {
    ...ambiente(),
    DB: fakeDb({ usuario: { id: 5, email: 'dono@maninho.test', updated_at: '2026-12-19 10:00:00' },
                 respostas: { sessao: sessaoDoDono } }),
  };
  const corpo = await (await onRequestGet({ request: pedido('GET'), env })).json();
  assert.equal(corpo.configurada, true);
  assert.equal(corpo.email, 'dono@maninho.test');
  assert.equal(corpo.senha_minima, 10);
  assert.match(corpo.mcp_url, /^https:\/\/mcp\.maninhocriativos\.com\.br\/mcp$/);
  assert.ok(!('password_hash' in corpo) && !('senha' in corpo));
});
