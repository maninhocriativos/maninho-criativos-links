// A foto de quem escreveu sai só para o proprietário, e o aviso do CRM (sem sessão) não conta nada a ninguém.

import test from 'node:test';
import assert from 'node:assert/strict';

import { onRequestGet as foto } from '../hub/functions/api/foto/[id].js';
import { onRequestPost as avisar } from '../hub/functions/api/interno/perfis.js';
import { ambienteDeTeste, configurarApp, criarAutorizacao, criarSessao, pedido, vincularUsuario } from './helpers/hub-ambiente.mjs';

const DONO = 'dono@maninho.test';

async function cenario() {
  const env = ambienteDeTeste({
    respostas: [{ teste: url => url.includes('/igsid-9'), corpo: { id: 'igsid-9', name: 'Ana Exemplo', username: 'ana.exemplo' } }],
    extra: { ADMIN_EMAIL: DONO },
  });
  env.MIDIA = { get: async chave => (chave === 'hub-midia/perfil/9' ? { body: 'bytes', httpMetadata: { contentType: 'image/png' } } : null) };
  await configurarApp(env);
  const empresaId = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  await vincularUsuario(env, { companyId: empresaId, email: DONO });
  await vincularUsuario(env, { companyId: empresaId, email: 'outra@maninho.test' });
  const { contaIds } = await criarAutorizacao(env, { companyId: empresaId, portfolio: 'p', token: 'token-secreto', contas: [{ id: '100', username: 'contaa' }] });
  const { id } = await env.DB.prepare(
    `INSERT INTO hub_conversations (ig_account_id, company_id, participante_id, ultima_mensagem_em, ultima_entrada_em, foto_chave)
     VALUES (?, ?, 'igsid-9', datetime('now'), datetime('now'), 'hub-midia/perfil/9') RETURNING id`
  ).bind(contaIds[0], empresaId).first();
  const abrir = async (email, alvo = id) => foto({
    env, params: { id: String(alvo) },
    request: pedido(`/api/foto/${alvo}`, { sessao: email ? await criarSessao(env, { email, empresaAtiva: empresaId }) : undefined }),
  });
  return { env, id, abrir };
}

test('a foto abre para o proprietário e para mais ninguém', async () => {
  const { id, abrir } = await cenario();
  const boa = await abrir(DONO);
  assert.equal(boa.status, 200);
  assert.equal(boa.headers.get('Content-Type'), 'image/png');
  assert.match(boa.headers.get('Cache-Control'), /^private/);
  assert.equal((await abrir(null)).status, 401);
  assert.equal((await abrir('outra@maninho.test')).status, 403);
  assert.equal((await abrir(DONO, id + 999)).status, 404);
});

test('o aviso do CRM busca o nome que falta e a resposta não revela nada', async () => {
  const { env, id } = await cenario();
  const tarefas = [];
  const resposta = await avisar({ env, request: pedido('/api/interno/perfis', { metodo: 'POST' }), waitUntil: t => tarefas.push(t) });
  assert.equal(resposta.status, 202);
  assert.deepEqual(await resposta.json(), { ok: true });
  await Promise.all(tarefas);
  const linha = await env.DB.prepare('SELECT participante_nome AS nome FROM hub_conversations WHERE id = ?').bind(id).first();
  assert.equal(linha.nome, 'Ana Exemplo');

  // Já resolvido: repetir a chamada não vai de novo à Meta.
  const antes = env.chamadas.length;
  await avisar({ env, request: pedido('/api/interno/perfis', { metodo: 'POST' }) });
  assert.equal(env.chamadas.length, antes);
});
