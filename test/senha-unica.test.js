import test from 'node:test';
import assert from 'node:assert/strict';

import { senhaDoPainel } from '../functions/api/admin/_senha-painel.js';

const env = { ADMIN_EMAIL: 'dono@teste.invalid' };

async function comPainel(resposta, acao) {
  const original = globalThis.fetch;
  const pedidos = [];
  globalThis.fetch = async (url, opcoes) => {
    pedidos.push({ url, corpo: JSON.parse(opcoes.body) });
    if (resposta instanceof Error) throw resposta;
    return resposta;
  };
  try { return { valor: await acao(), pedidos }; } finally { globalThis.fetch = original; }
}

test('senha aceita pelo painel vale nos outros sistemas', async () => {
  const { valor, pedidos } = await comPainel(Response.json({ ok: true }), () => senhaDoPainel(env, ' Dono@teste.invalid ', 'senha-certa'));
  assert.equal(valor, true);
  assert.equal(pedidos[0].url, 'https://links.maninhocriativos.com.br/api/admin/login');
  assert.deepEqual(pedidos[0].corpo, { email: 'dono@teste.invalid', password: 'senha-certa' });
});

test('recusa, página no lugar da API e queda do painel negam a entrada', async () => {
  for (const resposta of [Response.json({ error: 'x' }, { status: 401 }), new Response('<html>'), new Error('fora do ar')]) {
    const { valor } = await comPainel(resposta, () => senhaDoPainel(env, 'dono@teste.invalid', 'qualquer'));
    assert.equal(valor, false);
  }
});

test('só o proprietário é consultado: a senha de outra pessoa não sai do sistema', async () => {
  const { valor, pedidos } = await comPainel(Response.json({ ok: true }), () => senhaDoPainel(env, 'outra@teste.invalid', 'senha'));
  assert.equal(valor, false);
  assert.equal(pedidos.length, 0);
  const semDono = await comPainel(Response.json({ ok: true }), () => senhaDoPainel({}, '', 'senha'));
  assert.equal(semDono.valor, false);
  assert.equal(semDono.pedidos.length, 0);
});
