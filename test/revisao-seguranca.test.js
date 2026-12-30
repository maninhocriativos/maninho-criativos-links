// Conta, arquivos, aviso de pagamento e reenvio: com o banco de verdade, sem rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

import { hashToken } from '../functions/api/admin/_auth.js';
import { chaveDoCodigo, onRequestPost as pedirCodigo } from '../functions/api/admin/password-reset.js';
import { onRequestPost as confirmar } from '../functions/api/admin/password-reset/confirm.js';
import { onRequestGet as arquivo } from '../functions/uploads/[[path]].js';
import { onRequestPost as avisoDePagamento } from '../functions/api/infinitepay/webhook.js';
import { onRequestPost as webhook } from '../hub/functions/api/webhooks/meta/instagram.js';
import { limparFalhas } from '../hub/functions/api/_seguranca.js';
import { ambienteDeTeste, assinar, configurarApp, criarAutorizacao, criarEmpresa } from './helpers/hub-ambiente.mjs';

/** Todas as migrações, na ordem, sobre o mesmo adaptador do Hub. */
function painel() {
  const env = ambienteDeTeste(), db = env.DB._sqlite;
  db.exec('PRAGMA foreign_keys = OFF');
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()) db.exec(`DROP TABLE "${name}"`);
  for (const f of readdirSync('migrations').filter(n => n.endsWith('.sql')).sort()) db.exec(readFileSync(`migrations/${f}`, 'utf8'));
  return env;
}
const post = (corpo) => new Request('https://links.teste/api', { method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.0.1' }, body: JSON.stringify(corpo) });

test('trocar a senha não aprova nem reativa conta; conta ativa troca e entra', async () => {
  for (const [status, esperado] of [['pending', 403], ['disabled', 403], ['active', 200]]) {
    const env = painel();
    const { id } = await env.DB.prepare("INSERT INTO admin_users (name, email, password_hash, role, status) VALUES ('Ana', 'ana@exemplo.com', 'antiga', 'editor', ?) RETURNING id").bind(status).first();
    await env.DB.prepare("INSERT INTO admin_login_challenges (id, email, user_id, code_hash, purpose, expires_at) VALUES ('d1', 'ana@exemplo.com', ?, ?, 'password-reset', datetime('now', '+30 minutes'))").bind(id, await hashToken(chaveDoCodigo('d1', '123456'))).run();
    const r = await confirmar({ env, request: post({ challenge_id: 'd1', code: '123456', senha: 'senha-nova-123', senha_confirmacao: 'senha-nova-123' }) });
    const conta = await env.DB.prepare('SELECT status, password_hash FROM admin_users').first();
    assert.deepEqual([r.status, conta.status, conta.password_hash === 'antiga', Boolean(r.headers.get('Set-Cookie'))], [esperado, status, esperado === 403, esperado === 200], status);
  }
});

test('só conta ativa recebe código, e a resposta é igual para todos', async () => {
  const antes = globalThis.fetch; let emails = 0;
  globalThis.fetch = async () => { emails += 1; return Response.json({ id: 'x' }); };
  try {
    for (const [status, n] of [['pending', 0], ['disabled', 0], ['active', 1]]) {
      emails = 0; const env = { ...painel(), RESEND_API_KEY: 'x', RESEND_FROM_EMAIL: 'x@exemplo.com' };
      await env.DB.prepare("INSERT INTO admin_users (name, email, password_hash, role, status) VALUES ('Ana', 'ana@exemplo.com', 'x', 'editor', ?)").bind(status).run();
      const esperas = [], r = await pedirCodigo({ env, waitUntil: p => esperas.push(p), request: post({ email: 'ana@exemplo.com' }) });
      await Promise.all(esperas); assert.deepEqual([r.status, emails], [200, n], status);
    }
  } finally { globalThis.fetch = antes; }
});

test('endereço público só entrega imagem do portfólio e assinatura', async () => {
  const pedidos = [], env = { STORAGE: { get: async k => { pedidos.push(k); return { body: 'x', httpEtag: '"1"', writeHttpMetadata() {} }; } } };
  const abre = async p => (await arquivo({ env, params: { path: p.split('/') } })).status;
  assert.equal(await abre('portfolio/foto-1.webp'), 200); assert.equal(await abre('signatures/abc.png'), 200);
  for (const p of ['receipts/2026/1.pdf', 'receipts/1.pdf', 'hub-midia/1.jpg', 'instagram/leitura/x.jpg', 'portfolio/../receipts/1.pdf', 'portfolio/a/b.png', '']) assert.equal(await abre(p), 404, p);
  assert.equal(pedidos.length, 2, 'o recusado nem chega ao armazenamento');
});

test('pagamento: falha na conferência pede reenvio, e o reenvio dá a baixa', async () => {
  const antes = globalThis.fetch, env = { ...painel(), INFINITEPAY_HANDLE: 'loja' };
  await env.DB.prepare("INSERT INTO cash_transactions (type, category, description, amount_cents, due_date, status, payment_provider, infinitepay_order_nsu) VALUES ('income', 'Site', 'Site', 15000, '2026-12-30', 'pending', 'infinitepay', 'o1')").run();
  const avisar = () => avisoDePagamento({ env, waitUntil() {}, request: post({ order_nsu: 'o1', transaction_nsu: 't1', invoice_slug: 's1' }) });
  const situacao = async () => (await env.DB.prepare('SELECT status FROM cash_transactions').first()).status;
  try {
    globalThis.fetch = async () => { throw new Error('fora do ar'); };
    assert.deepEqual([(await avisar()).status, await situacao()], [503, 'pending']);
    globalThis.fetch = async () => Response.json({ success: true, paid: true, amount: 15000, paid_amount: 15000, capture_method: 'pix' });
    assert.deepEqual([(await avisar()).status, await situacao()], [200, 'paid']);
  } finally { globalThis.fetch = antes; }
});

test('Direct: se gravar falha, a Meta é avisada e o reenvio entra uma vez só', async () => {
  const env = ambienteDeTeste(); await configurarApp(env, { appSecret: 'segredo-de-teste', verifyToken: 'v' });
  await criarAutorizacao(env, { companyId: await criarEmpresa(env, 'A', 'a'), portfolio: 'p', token: 't', contas: [{ id: '100', username: 'a', status: 'ativo' }] });
  const texto = JSON.stringify({ object: 'instagram', entry: [{ id: '100', time: Date.now(), messaging: [{ sender: { id: 'c1' }, recipient: { id: '100' }, timestamp: Date.now(), message: { mid: 'm1', text: 'Oi' } }] }] });
  const manda = async () => (await webhook({ env, request: new Request('https://hub.teste/w', { method: 'POST', headers: { 'X-Hub-Signature-256': await assinar('segredo-de-teste', texto) }, body: texto }) })).status;
  const total = () => env.DB._sqlite.prepare('SELECT COUNT(*) AS n FROM hub_messages').get().n;
  const preparar = env.DB.prepare;
  env.DB.prepare = sql => { if (/INSERT[\s\S]*hub_messages/.test(sql)) throw new Error('banco ocupado'); return preparar(sql); };
  assert.deepEqual([await manda(), total()], [500, 0]);
  env.DB.prepare = preparar;
  assert.deepEqual([await manda(), total(), await manda(), total()], [200, 1, 200, 1]);
});

test('Hub: teste que passa libera os envios que uma recusa antiga segurava', async () => {
  const env = ambienteDeTeste(); env.DB._sqlite.exec('PRAGMA foreign_keys = OFF');
  const colunas = env.DB._sqlite.prepare('PRAGMA table_info(hub_envio_recuo)').all().filter(c => (c.notnull && c.dflt_value === null) || c.name === 'ig_account_id').map(c => c.name);
  env.DB._sqlite.prepare(`INSERT INTO hub_envio_recuo (${colunas}) VALUES (${colunas.map(() => '7')})`).run();
  await limparFalhas(env, 7);
  assert.equal(env.DB._sqlite.prepare('SELECT COUNT(*) AS n FROM hub_envio_recuo').get().n, 0);
});
