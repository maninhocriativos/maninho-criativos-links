// Fluxo de login do Instagram: iniciar, retornar e vincular — com o banco real.

import test from 'node:test';
import assert from 'node:assert/strict';

import { onRequestPost as iniciar } from '../hub/functions/api/integracoes/instagram/iniciar.js';
import { onRequestGet as callback } from '../hub/functions/api/integracoes/instagram/callback.js';
import { onRequestGet as lerSessao } from '../hub/functions/api/sessao.js';
import { onRequestGet as lerConfig } from '../hub/functions/api/configuracoes.js';
import { urlDoDialogo, versaoGraph } from '../hub/functions/api/_meta.js';
import { hashDe } from '../hub/functions/api/_cripto.js';
import {
  ambienteDeTeste, configurarApp, criarEmpresa, criarSessao, pedido, vincularUsuario,
} from './helpers/hub-ambiente.mjs';

// Conectar perfil PRÓPRIO pelo Hub é do dono, na empresa interna.
const GESTOR = 'dono@maninho.test';

/** Cenário base: uma empresa, um gestor, app configurado. */
async function cenario(respostas = []) {
  const env = ambienteDeTeste({ respostas });
  // A migração já semeia a empresa interna da Maninho.
  const empresaId = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  await vincularUsuario(env, { companyId: empresaId, email: GESTOR, papel: 'gestor' });
  await configurarApp(env);
  const sessao = await criarSessao(env, { email: GESTOR, papelPlataforma: 'plataforma', empresaAtiva: empresaId });
  return { env, empresaId, sessao };
}

function respostasDeLogin({ token = 'token-sistema-A', portfolio = 'portfolio-A', contas = [] } = {}) {
  return [
    { teste: url => url.includes('/oauth/access_token'), corpo: { access_token: token } },
    { teste: url => url.includes('/me?') || url.endsWith('/me'), corpo: { id: 'user-sistema', client_business_id: portfolio } },
    { teste: url => url.includes('/me/assigned_instagram_accounts'), corpo: { data: contas } },
  ];
}

function destino(resposta) {
  return new URL(resposta.headers.get('Location'));
}

/** Refaz o state como o iniciar faria, para testar o callback isolado. */
async function semearState(env, { sessaoId, empresaId, expiraMinutos = 10, usado = false }) {
  const state = `state-${crypto.randomUUID()}`;
  await env.DB.prepare(
    `INSERT INTO hub_oauth_states
       (state_hash, session_id, operador, company_id, app_slug, ambiente, meta_app_id, config_id, retorno, expira_em, usado_em)
     VALUES (?, ?, ?, ?, 'instagram-direct', 'teste', '1234567890', '9876543210', '/instagram',
             datetime('now', ?), ?)`
  ).bind(
    await hashDe(state), sessaoId, GESTOR, empresaId,
    `${expiraMinutos >= 0 ? '+' : '-'}${Math.abs(expiraMinutos)} minutes`,
    usado ? '2026-01-01 00:00:00' : null,
  ).run();
  return state;
}

// ──────────────────────────────────────────────
// Passo 1 — iniciar
// ──────────────────────────────────────────────

test('iniciar exige sessao', async () => {
  const { env } = await cenario();
  const resposta = await iniciar({ request: pedido('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: {} }), env });
  assert.equal(resposta.status, 401);
});

test('iniciar exige verificacao de origem', async () => {
  const { env, sessao } = await cenario();
  const resposta = await iniciar({
    request: pedido('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: {}, sessao, comCsrf: false }),
    env,
  });
  assert.equal(resposta.status, 403);
});

test('quem nao e o proprietario nao conecta perfil pelo Hub', async () => {
  const env = ambienteDeTeste();
  const empresaId = await criarEmpresa(env, 'Cliente A', 'cliente-a');
  await vincularUsuario(env, { companyId: empresaId, email: 'atendente@maninho.test', papel: 'atendente' });
  await configurarApp(env);
  const sessao = await criarSessao(env, { email: 'atendente@maninho.test', empresaAtiva: empresaId });

  const resposta = await iniciar({ request: pedido('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: {}, sessao }), env });
  assert.equal(resposta.status, 403);
  assert.match((await resposta.json()).error, /exclusiva do propriet/i);
});

test('sem empresa ativa o inicio para e pede a selecao', async () => {
  const env = ambienteDeTeste();
  const empresaId = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  await vincularUsuario(env, { companyId: empresaId, email: GESTOR });
  await configurarApp(env);
  const sessao = await criarSessao(env, { email: GESTOR, papelPlataforma: 'plataforma', empresaAtiva: null });

  const resposta = await iniciar({ request: pedido('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: {}, sessao }), env });
  assert.equal(resposta.status, 409);
});

test('sem app secret o inicio nao gera state', async () => {
  const env = ambienteDeTeste();
  const empresaId = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  await vincularUsuario(env, { companyId: empresaId, email: GESTOR });
  await configurarApp(env, { appSecret: '' });
  const sessao = await criarSessao(env, { email: GESTOR, papelPlataforma: 'plataforma', empresaAtiva: empresaId });

  const resposta = await iniciar({ request: pedido('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: {}, sessao }), env });
  assert.equal(resposta.status, 409);
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_oauth_states`).first();
  assert.equal(total.n, 0);
});

test('iniciar devolve a URL da Meta e guarda o state ligado a sessao', async () => {
  const { env, empresaId, sessao } = await cenario();
  const resposta = await iniciar({ request: pedido('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: { retorno: '/instagram' }, sessao }), env });
  assert.equal(resposta.status, 200);
  const corpo = await resposta.json();

  const url = new URL(corpo.url);
  assert.equal(url.hostname, 'www.facebook.com');
  assert.equal(url.searchParams.get('client_id'), '1234567890');
  assert.equal(url.searchParams.get('config_id'), '9876543210');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://hub.teste/api/integracoes/instagram/callback');
  // Com config_id a Meta ignora scope: não mandamos permissão solta.
  assert.equal(url.searchParams.get('scope'), null);

  const state = url.searchParams.get('state');
  assert.ok(state && state.length >= 40, 'state precisa ser opaco e longo');
  // O state não carrega nada que venha do navegador: nem IDs da Meta, nem o
  // operador, nem a empresa. Dois inícios seguidos dão valores sem relação.
  assert.doesNotMatch(state, /1234567890|9876543210/);
  assert.doesNotMatch(state, /gestor|dono|cliente/i);
  const segunda = await iniciar({ request: pedido('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: {}, sessao }), env });
  const outroState = new URL((await segunda.json()).url).searchParams.get('state');
  assert.notEqual(outroState, state);

  const guardado = await env.DB.prepare(`SELECT session_id, company_id, operador, usado_em FROM hub_oauth_states WHERE state_hash = ?`)
    .bind(await hashDe(state)).first();
  assert.equal(guardado.session_id, sessao.id);
  assert.equal(guardado.company_id, empresaId);
  assert.equal(guardado.operador, GESTOR);
  assert.equal(guardado.usado_em, null);
  // A interface vê o nome da empresa que vai receber a conexão.
  assert.equal(corpo.empresa.nome, 'Maninho Criativos');
  assert.match(corpo.aviso, /Maninho Criativos/);
});

test('a URL colada do painel da Meta tem prioridade', () => {
  const url = new URL(urlDoDialogo({
    dialogoUrl: 'https://www.facebook.com/dialog/oauth?client_id=999&config_id=888&extra=1',
    appId: '111', configId: '222',
    redirectUri: 'https://hub.teste/api/integracoes/instagram/callback',
    state: 'abc', graphVersion: 'v27.0',
  }));
  assert.equal(url.searchParams.get('client_id'), '999');
  assert.equal(url.searchParams.get('extra'), '1');
  assert.equal(url.searchParams.get('state'), 'abc');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://hub.teste/api/integracoes/instagram/callback');
});

test('versao da Graph API e normalizada', () => {
  assert.equal(versaoGraph('27.0'), 'v27.0');
  assert.equal(versaoGraph('v23.0'), 'v23.0');
  assert.equal(versaoGraph('abacaxi'), 'v27.0');
  assert.equal(versaoGraph(''), 'v27.0');
});

// ──────────────────────────────────────────────
// Passo 3 — callback
// ──────────────────────────────────────────────

test('retorno sem state nao chega na Meta', async () => {
  const { env } = await cenario();
  const resposta = await callback({ request: pedido('/api/integracoes/instagram/callback?code=abc'), env });
  assert.equal(resposta.status, 302);
  assert.equal(destino(resposta).searchParams.get('motivo'), 'state_ausente');
  assert.equal(env.chamadas.length, 0);
});

test('state desconhecido e recusado', async () => {
  const { env, sessao } = await cenario();
  const resposta = await callback({ request: pedido('/api/integracoes/instagram/callback?code=abc&state=inventado', { sessao }), env });
  assert.equal(destino(resposta).searchParams.get('motivo'), 'state_invalido');
  assert.equal(env.chamadas.length, 0);
});

test('state expirado e recusado', async () => {
  const { env, empresaId, sessao } = await cenario();
  const state = await semearState(env, { sessaoId: sessao.id, empresaId, expiraMinutos: -1 });
  const resposta = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=abc&state=${state}`, { sessao }), env });
  assert.equal(destino(resposta).searchParams.get('motivo'), 'state_expirado');
  assert.equal(env.chamadas.length, 0);
});

test('state reutilizado e recusado na segunda vez', async () => {
  const { env, empresaId, sessao } = await cenario(respostasDeLogin({ contas: [{ id: '17841400000000001', username: 'clientea' }] }));
  const state = await semearState(env, { sessaoId: sessao.id, empresaId });

  const primeira = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=abc&state=${state}`, { sessao }), env });
  assert.equal(destino(primeira).searchParams.get('conexao'), 'ok');

  const chamadasAntes = env.chamadas.length;
  const segunda = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=abc&state=${state}`, { sessao }), env });
  assert.equal(destino(segunda).searchParams.get('motivo'), 'state_reutilizado');
  // A repetição não gera nenhuma chamada nova à Meta.
  assert.equal(env.chamadas.length, chamadasAntes);
});

test('state de outra sessao e recusado', async () => {
  const { env, empresaId, sessao } = await cenario();
  const outra = await criarSessao(env, { email: GESTOR, empresaAtiva: empresaId });
  const state = await semearState(env, { sessaoId: sessao.id, empresaId });

  const resposta = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=abc&state=${state}`, { sessao: outra }), env });
  assert.equal(destino(resposta).searchParams.get('motivo'), 'sessao_diferente');
  assert.equal(env.chamadas.length, 0);
});

test('cancelamento na Meta volta sem erro e sem gravar nada', async () => {
  const { env, empresaId, sessao } = await cenario();
  const state = await semearState(env, { sessaoId: sessao.id, empresaId });
  const resposta = await callback({
    request: pedido(`/api/integracoes/instagram/callback?error=access_denied&error_reason=user_denied&state=${state}`, { sessao }),
    env,
  });
  assert.equal(destino(resposta).searchParams.get('conexao'), 'cancelado');
  assert.equal(env.chamadas.length, 0);
  const autorizacoes = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_authorizations`).first();
  assert.equal(autorizacoes.n, 0);
});

test('retorno sem code nao troca token', async () => {
  const { env, empresaId, sessao } = await cenario();
  const state = await semearState(env, { sessaoId: sessao.id, empresaId });
  const resposta = await callback({ request: pedido(`/api/integracoes/instagram/callback?state=${state}`, { sessao }), env });
  assert.equal(destino(resposta).searchParams.get('motivo'), 'sem_codigo');
  assert.equal(env.chamadas.length, 0);
});

test('login sem perfis avisa o motivo e oferece reconexao', async () => {
  const { env, empresaId, sessao } = await cenario(respostasDeLogin({ contas: [] }));
  const state = await semearState(env, { sessaoId: sessao.id, empresaId });
  const resposta = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=abc&state=${state}`, { sessao }), env });
  assert.equal(destino(resposta).searchParams.get('conexao'), 'sem_perfis');
  const contas = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_ig_accounts`).first();
  assert.equal(contas.n, 0);
});

test('dois perfis do mesmo portfolio esperam confirmacao do gestor', async () => {
  const { env, empresaId, sessao } = await cenario(respostasDeLogin({
    contas: [
      { id: '17841400000000001', username: 'lojacliente' },
      { id: '17841400000000002', username: 'atendimentocliente' },
    ],
  }));
  const state = await semearState(env, { sessaoId: sessao.id, empresaId });
  const resposta = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=abc&state=${state}`, { sessao }), env });

  assert.equal(destino(resposta).searchParams.get('conexao'), 'selecionar');
  // Nada é repassado automaticamente: nenhuma conta vira vínculo sozinha.
  const contas = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_ig_accounts`).first();
  assert.equal(contas.n, 0);
  const autorizacao = await env.DB.prepare(`SELECT perfis_oferecidos, client_business_id FROM hub_authorizations`).first();
  assert.equal(JSON.parse(autorizacao.perfis_oferecidos).length, 2);
  assert.equal(autorizacao.client_business_id, 'portfolio-A');
});

test('perfil unico e vinculado com webhook pendente e token cifrado', async () => {
  const { env, empresaId, sessao } = await cenario(respostasDeLogin({
    token: 'token-sistema-A', contas: [{ id: '17841400000000001', username: 'clientea' }],
  }));
  const state = await semearState(env, { sessaoId: sessao.id, empresaId });
  await callback({ request: pedido(`/api/integracoes/instagram/callback?code=abc&state=${state}`, { sessao }), env });

  const conta = await env.DB.prepare(`SELECT ig_user_id, username, status, company_id FROM hub_ig_accounts`).first();
  assert.equal(conta.ig_user_id, '17841400000000001');
  assert.equal(conta.status, 'webhook_pendente');
  assert.equal(conta.company_id, empresaId);

  const autorizacao = await env.DB.prepare(`SELECT token_cifra, token_iv, token_aad, token_origem FROM hub_authorizations`).first();
  assert.equal(autorizacao.token_origem, 'login');
  assert.ok(autorizacao.token_cifra.length > 10);
  assert.ok(autorizacao.token_iv.length > 10);
  // O token em claro não está em lugar nenhum do banco.
  assert.doesNotMatch(autorizacao.token_cifra, /token-sistema-A/);
  assert.match(autorizacao.token_aad, /empresa=/);
});

test('o code e o segredo vao no servidor, nunca na URL de volta', async () => {
  const { env, empresaId, sessao } = await cenario(respostasDeLogin({ contas: [{ id: '1', username: 'x' }] }));
  const state = await semearState(env, { sessaoId: sessao.id, empresaId });
  const resposta = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=codigo-secreto&state=${state}`, { sessao }), env });

  const location = resposta.headers.get('Location');
  assert.doesNotMatch(location, /codigo-secreto|segredo-de-teste|token-sistema/);
  assert.doesNotMatch(location, /code=|access_token=/);

  // A troca foi feita no servidor, com client_secret.
  const troca = env.chamadas.find(chamada => chamada.url.includes('/oauth/access_token'));
  assert.ok(troca.url.includes('client_secret=segredo-de-teste-abcdef'));
  assert.ok(troca.url.includes('redirect_uri=https%3A%2F%2Fhub.teste%2Fapi%2Fintegracoes%2Finstagram%2Fcallback'));
});

test('cada empresa usa o proprio token nas chamadas a Meta', async () => {
  const env = ambienteDeTeste({
    respostas: [
      ...respostasDeLogin({ token: 'token-da-A', portfolio: 'portfolio-A', contas: [{ id: '111', username: 'empresaa' }] }),
      ...respostasDeLogin({ token: 'token-da-B', portfolio: 'portfolio-B', contas: [{ id: '222', username: 'empresab' }] }),
    ],
  });
  await configurarApp(env);
  const empresaA = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const empresaB = await criarEmpresa(env, 'Empresa B', 'empresa-b');
  await vincularUsuario(env, { companyId: empresaA, email: GESTOR });
  await vincularUsuario(env, { companyId: empresaB, email: GESTOR });

  // Duas abas, duas sessões, empresas ativas diferentes.
  const abaA = await criarSessao(env, { email: GESTOR, empresaAtiva: empresaA });
  const abaB = await criarSessao(env, { email: GESTOR, empresaAtiva: empresaB });
  const stateA = await semearState(env, { sessaoId: abaA.id, empresaId: empresaA });
  const stateB = await semearState(env, { sessaoId: abaB.id, empresaId: empresaB });

  await callback({ request: pedido(`/api/integracoes/instagram/callback?code=a&state=${stateA}`, { sessao: abaA }), env });
  await callback({ request: pedido(`/api/integracoes/instagram/callback?code=b&state=${stateB}`, { sessao: abaB }), env });

  const linhas = await env.DB.prepare(
    `SELECT a.company_id, a.client_business_id, c.ig_user_id
       FROM hub_authorizations a JOIN hub_ig_accounts c ON c.authorization_id = a.id
      ORDER BY a.company_id`
  ).all();
  assert.deepEqual(linhas.results.map(l => [l.company_id, l.client_business_id, l.ig_user_id]), [
    [empresaA, 'portfolio-A', '111'],
    [empresaB, 'portfolio-B', '222'],
  ]);

  // Cada consulta de contas foi feita com o token daquela empresa.
  const consultas = env.chamadas.filter(chamada => chamada.url.includes('assigned_instagram_accounts'));
  assert.deepEqual(consultas.map(c => c.headers.Authorization), ['Bearer token-da-A', 'Bearer token-da-B']);
});

test('a mesma conta nao pode ficar ativa em duas empresas', async () => {
  const env = ambienteDeTeste({
    respostas: [
      ...respostasDeLogin({ token: 'token-A', portfolio: 'portfolio-A', contas: [{ id: '999', username: 'disputada' }] }),
      ...respostasDeLogin({ token: 'token-B', portfolio: 'portfolio-B', contas: [{ id: '999', username: 'disputada' }] }),
    ],
  });
  await configurarApp(env);
  const empresaA = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const empresaB = await criarEmpresa(env, 'Empresa B', 'empresa-b');
  await vincularUsuario(env, { companyId: empresaA, email: GESTOR });
  await vincularUsuario(env, { companyId: empresaB, email: GESTOR });
  const abaA = await criarSessao(env, { email: GESTOR, empresaAtiva: empresaA });
  const abaB = await criarSessao(env, { email: GESTOR, empresaAtiva: empresaB });

  const stateA = await semearState(env, { sessaoId: abaA.id, empresaId: empresaA });
  const primeira = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=a&state=${stateA}`, { sessao: abaA }), env });
  assert.equal(destino(primeira).searchParams.get('conexao'), 'ok');

  const stateB = await semearState(env, { sessaoId: abaB.id, empresaId: empresaB });
  const segunda = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=b&state=${stateB}`, { sessao: abaB }), env });
  assert.equal(destino(segunda).searchParams.get('motivo'), 'conta_em_outra_empresa');

  const contas = await env.DB.prepare(`SELECT company_id FROM hub_ig_accounts WHERE status <> 'desconectado'`).all();
  assert.deepEqual(contas.results.map(linha => linha.company_id), [empresaA]);
});

test('token revogado na troca volta como falha, sem gravar autorizacao', async () => {
  const { env, empresaId, sessao } = await cenario([
    { teste: url => url.includes('/oauth/access_token'), status: 400, corpo: { error: { message: 'Invalid verification code', code: 100 } } },
  ]);
  const state = await semearState(env, { sessaoId: sessao.id, empresaId });
  const resposta = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=abc&state=${state}`, { sessao }), env });
  assert.equal(destino(resposta).searchParams.get('motivo'), 'falha_na_troca');
  const autorizacoes = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_authorizations`).first();
  assert.equal(autorizacoes.n, 0);
});

// ──────────────────────────────────────────────
// A interface nunca recebe segredo salvo
// ──────────────────────────────────────────────

test('sessao e configuracoes nunca devolvem segredo nenhum', async () => {
  const env = ambienteDeTeste();
  const empresaId = await criarEmpresa(env, 'Cliente A', 'cliente-a');
  await vincularUsuario(env, { companyId: empresaId, email: 'dono@maninho.test' });
  await configurarApp(env, { appSecret: 'segredo-absoluto-xyz', verifyToken: 'verificacao-absoluta-xyz' });
  const sessao = await criarSessao(env, { email: 'dono@maninho.test', papelPlataforma: 'plataforma', empresaAtiva: empresaId });

  const corpoSessao = await (await lerSessao({ request: pedido('/api/sessao', { sessao }), env })).text();
  const corpoConfig = await (await lerConfig({ request: pedido('/api/configuracoes', { sessao }), env })).text();

  for (const corpo of [corpoSessao, corpoConfig]) {
    assert.doesNotMatch(corpo, /segredo-absoluto-xyz/);
    assert.doesNotMatch(corpo, /verificacao-absoluta-xyz/);
    assert.doesNotMatch(corpo, /"app_secret"\s*:\s*"[^"]/);
  }
  // Mas o estado aparece, para a tela poder mostrar a pendência.
  const config = JSON.parse(corpoConfig);
  assert.equal(config.app_secret.cadastrado, true);
  assert.equal(config.verify_token.cadastrado, true);
  assert.equal(config.enderecos.redirecionamento, 'https://hub.teste/api/integracoes/instagram/callback');
  assert.equal(config.enderecos.webhook, 'https://hub.teste/api/webhooks/meta/instagram');
});
