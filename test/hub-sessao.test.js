// Quem usa o Hub não é posto para fora; quem troca a senha derruba o que estava aberto.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { hashPassword } from '../functions/api/admin/_auth.js';
import { onRequestGet as ver, onRequestPost as entrar } from '../hub/functions/api/sessao.js';
import { ambienteDeTeste, cookieDaResposta, criarEmpresa } from './helpers/hub-ambiente.mjs';

const EMAIL = 'dono@maninho.test';
const abrir = (env, cookie) => ver({ env, request: new Request('https://hub.teste/api/sessao', { headers: { Cookie: cookie } }) });
const login = (env, senha) => entrar({ env, request: new Request('https://hub.teste/api/sessao', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: EMAIL, senha }) }) });

async function logado() {
  const env = ambienteDeTeste();
  await criarEmpresa(env, 'Outra', 'outra');
  await env.DB.prepare("INSERT INTO admin_users (name, email, password_hash, role, status, email_verified_at) VALUES ('Dono', ?, ?, 'admin', 'active', 'x')").bind(EMAIL, await hashPassword('certa-de-teste')).run();
  const resposta = await login(env, 'certa-de-teste');
  assert.equal(resposta.status, 200);
  const cookie = `mh_sessao=${cookieDaResposta(resposta, 'mh_sessao')}; mh_csrf=${cookieDaResposta(resposta, 'mh_csrf')}`;
  return { env, cookie, dias: async () => (await env.DB.prepare("SELECT julianday(expira_em) - julianday('now') AS d FROM hub_sessions").first()).d };
}

test('a sessão dura 30 dias e cada visita renova, no banco e no navegador', async () => {
  const { env, cookie, dias } = await logado();
  assert.ok(await dias() > 29.9);
  await env.DB.prepare("UPDATE hub_sessions SET expira_em = datetime('now', '+1 hours')").run();
  const resposta = await abrir(env, cookie);
  assert.equal((await resposta.json()).autenticado, true);
  assert.ok(await dias() > 29.9);
  assert.match(resposta.headers.get('Set-Cookie'), /mh_sessao=[^;]+;.*HttpOnly.*Max-Age=2592000/);
});

test('trocar a senha ou desligar a conta derruba a sessão', async () => {
  for (const mudanca of ["senha_redefinida_em = datetime('now', '+1 minutes')", "status = 'disabled'"]) {
    const { env, cookie } = await logado();
    await env.DB.prepare(`UPDATE admin_users SET ${mudanca}`).run();
    assert.equal((await (await abrir(env, cookie)).json()).autenticado, false, mudanca);
  }
});

test('senha errada diz que é a senha, e a tela não troca por sessão expirada', async () => {
  const { env } = await logado();
  const resposta = await login(env, 'errada');
  assert.equal(resposta.status, 401);
  assert.match((await resposta.json()).error, /senha não conferem/);
  assert.match(readFileSync(new URL('../hub/public/hub.js', import.meta.url), 'utf8'), /status === 401 && !\(caminho === '\/api\/sessao' && metodo === 'POST'\)/);
});
