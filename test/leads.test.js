import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { normalizeInstagram, normalizePhone, onRequestPost } from '../functions/api/leads.js';

function ambiente() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE leads (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL,
    instagram TEXT, service TEXT, message TEXT, page TEXT DEFAULT 'links' CHECK (page IN ('links','portfolio')));
    CREATE TABLE rate_limits (key TEXT, bucket INTEGER, count INTEGER, PRIMARY KEY(key, bucket));`);
  db.exec(readFileSync('migrations/0027_leads_origem.sql', 'utf8'));
  const prepare = sql => { let args = []; const s = {
    bind: (...a) => { args = a; return s; },
    run: async () => db.prepare(sql).run(...args),
    first: async () => db.prepare(sql).get(...args) ?? null }; return s; };
  return { db, env: { DB: { prepare } } };
}
const enviar = (env, body) => onRequestPost({ env, request: new Request('https://x/api/leads', { method: 'POST', body: JSON.stringify(body) }) });
const pedido = { request_id: '7f1c1c52-0a4e-4d3f-9d0e-0a6d3f1b2c3d', name: ' João Conceição ', phone: '(92) 90000-0000',
  instagram: 'https://www.instagram.com/Joao.Teste/?hl=pt', message: 'Linha 1\nLinha 2', service: 'Orçamento', origin: 'Cartão Orçamento' };

test('telefone é guardado com código do país', () => {
  for (const v of ['(92) 90000-0000', '92900000000', '092 90000-0000', '+55 92 90000-0000', '5592900000000'])
    assert.equal(normalizePhone(v), '5592900000000', v);
  assert.equal(normalizePhone('+351 912 345 678'), '351912345678');
  for (const v of ['90000-0000', '123', 'abc', '', '+55 92 123']) assert.equal(normalizePhone(v), '', v);
});

test('Instagram aceita usuário ou endereço do perfil', () => {
  for (const v of ['@Fulano.x', 'fulano.x', 'instagram.com/fulano.x/', 'https://www.instagram.com/fulano.x?igsh=1'])
    assert.equal(normalizeInstagram(v), '@fulano.x', v);
  for (const v of ['', '@', 'nome com espaço', 'https://exemplo.com/x']) assert.equal(normalizeInstagram(v), '', v);
});

test('pedido repetido fica em uma linha só e preserva as quebras de linha', async () => {
  const { db, env } = ambiente();
  assert.equal((await enviar(env, pedido)).status, 201);
  assert.equal((await enviar(env, pedido)).status, 201);
  const linhas = db.prepare('SELECT * FROM leads').all();
  assert.equal(linhas.length, 1);
  assert.equal(linhas[0].name, 'João Conceição');
  assert.equal(linhas[0].phone, '5592900000000');
  assert.equal(linhas[0].instagram, '@joao.teste');
  assert.equal(linhas[0].message, 'Linha 1\nLinha 2');
  assert.equal(linhas[0].origin, 'Cartão Orçamento');
});

test('os quatro campos são obrigatórios no servidor', async () => {
  const { db, env } = ambiente();
  for (const campo of ['name', 'phone', 'instagram', 'message'])
    assert.equal((await enviar(env, { ...pedido, [campo]: ' ' })).status, 400, campo);
  assert.equal(db.prepare('SELECT count(*) n FROM leads').get().n, 0);
});

test('formulário do portfólio continua aceito', async () => {
  const { db, env } = ambiente();
  for (let i = 0; i < 2; i++) assert.equal((await enviar(env, { name: 'Ana', phone: '92 90000-0000', page: 'portfolio' })).status, 201);
  assert.equal(db.prepare("SELECT count(*) n FROM leads WHERE page='portfolio'").get().n, 2);
});
