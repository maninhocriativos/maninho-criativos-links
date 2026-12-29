// Caixa de entrada do Hub: exclusiva do proprietário, e o envio pelo perfil
// certo. Depois da etapa multiempresa, a caixa do Hub atende SÓ a empresa
// interna da Maninho — cliente atende pelo CRM dele.

import test from 'node:test';
import assert from 'node:assert/strict';

import { onRequestGet as lerConversas } from '../hub/functions/api/conversas.js';
import { onRequestGet as lerMensagens, onRequestPost as responder } from '../hub/functions/api/conversas/[id]/mensagens.js';
import { onRequestPut as acaoPerfil, onRequestDelete as desconectar, onRequestPost as confirmarPerfis, onRequestGet as lerPerfis } from '../hub/functions/api/integracoes/instagram/contas.js';
import { onRequestPost as iniciarConexao } from '../hub/functions/api/integracoes/instagram/iniciar.js';
import { onRequestPut as trocarEmpresaRota } from '../hub/functions/api/empresas.js';
import { onRequestGet as baixarMidia } from '../hub/functions/api/midia/[id].js';
import { dentroDaJanela } from '../hub/functions/api/_meta.js';
import {
  ambienteDeTeste, configurarApp, criarAutorizacao, criarEmpresa, criarSessao, pedido, vincularUsuario,
} from './helpers/hub-ambiente.mjs';

// No ambiente de teste, ADMIN_EMAIL é o dono.
const DONO = 'dono@maninho.test';
const GESTOR_EXTERNO = 'gestor@cliente.test';

/**
 * Empresa interna da Maninho (a caixa do proprietário) e uma empresa cliente,
 * que existe só para provar que ela não alcança a caixa interna.
 */
async function cenario({ respostas = [], horasDesdeAUltimaEntrada = 1 } = {}) {
  const env = ambienteDeTeste({ respostas });
  await configurarApp(env);
  // A migração já semeia 'maninho-criativos'; usamos essa.
  const interna = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  const cliente = await criarEmpresa(env, 'Cliente Externo', 'cliente-externo');
  await vincularUsuario(env, { companyId: interna, email: DONO, papel: 'gestor' });
  await vincularUsuario(env, { companyId: cliente, email: GESTOR_EXTERNO, papel: 'gestor' });

  const a = await criarAutorizacao(env, {
    companyId: interna, portfolio: 'portfolio-maninho', token: 'token-maninho',
    contas: [{ id: '100', username: 'maninho1' }, { id: '101', username: 'maninho2' }],
  });
  const b = await criarAutorizacao(env, {
    companyId: cliente, portfolio: 'portfolio-cliente', token: 'token-cliente',
    contas: [{ id: '200', username: 'cliente1' }],
  });

  const conversas = {};
  for (const [nome, contaId, empresaId, participante] of [
    ['a', a.contaIds[0], interna, 'cliente-da-maninho'],
    ['a2', a.contaIds[1], interna, 'outro-da-maninho'],
    ['b', b.contaIds[0], cliente, 'cliente-do-cliente'],
  ]) {
    const linha = await env.DB.prepare(
      `INSERT INTO hub_conversations (ig_account_id, company_id, participante_id, ultima_mensagem_em, ultima_entrada_em)
       VALUES (?, ?, ?, datetime('now'), datetime('now', ?)) RETURNING id`
    ).bind(contaId, empresaId, participante, `-${horasDesdeAUltimaEntrada} hours`).first();
    conversas[nome] = linha.id;
    await env.DB.prepare(
      `INSERT INTO hub_messages (conversation_id, direcao, mid, tipo, texto, status, ocorrido_em)
       VALUES (?, 'entrada', ?, 'texto', 'Oi, tudo bem?', 'recebida', datetime('now', ?))`
    ).bind(linha.id, `entrada-${nome}`, `-${horasDesdeAUltimaEntrada} hours`).run();
  }

  return { env, interna, cliente, conversas, contasA: a.contaIds, contasB: b.contaIds };
}

const envioOk = (mid = 'mid-da-meta') => ({
  teste: url => url.includes('/messages'),
  corpo: { recipient_id: 'cliente', message_id: mid },
});

const sessaoDoDono = (env, empresaAtiva) => criarSessao(env, { email: DONO, papelPlataforma: 'plataforma', empresaAtiva });

// ──────────────────────────────────────────────
// A caixa é do proprietário — critério 2 do documento
// ──────────────────────────────────────────────

test('gestor de empresa cliente nao alcanca a caixa do Hub', async () => {
  const { env, cliente } = await cenario();
  const sessao = await criarSessao(env, { email: GESTOR_EXTERNO, empresaAtiva: cliente });

  const conversas = await lerConversas({ request: pedido('/api/conversas', { sessao }), env });
  const perfis = await lerPerfis({ request: pedido('/api/integracoes/instagram/contas', { sessao }), env });
  assert.equal(conversas.status, 403);
  assert.equal(perfis.status, 403);
  assert.match((await conversas.json()).error, /exclusiva do propriet/i);
});

test('gestor de empresa cliente nao conecta perfil pelo Hub', async () => {
  const { env, cliente } = await cenario();
  const sessao = await criarSessao(env, { email: GESTOR_EXTERNO, empresaAtiva: cliente });
  const resposta = await iniciarConexao({
    request: pedido('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: {}, sessao }),
    env,
  });
  assert.equal(resposta.status, 403);
  assert.equal(env.chamadas.length, 0);
});

test('nem o proprietario abre a caixa com uma empresa cliente ativa', async () => {
  const { env, cliente } = await cenario();
  // O dono existe, mas escolheu a empresa errada: a caixa continua fechada.
  const sessao = await sessaoDoDono(env, cliente);
  const resposta = await lerConversas({ request: pedido('/api/conversas', { sessao }), env });
  assert.equal(resposta.status, 403);
  assert.match((await resposta.json()).error, /empresa interna/i);
});

test('conta com papel admin, mas que nao e a do dono, tambem e barrada', async () => {
  const { env, interna } = await cenario();
  await vincularUsuario(env, { companyId: interna, email: 'outro.admin@maninho.test', papel: 'gestor' });
  // Papel de plataforma não basta: a identidade tem de ser a do proprietário.
  const sessao = await criarSessao(env, { email: 'outro.admin@maninho.test', papelPlataforma: 'plataforma', empresaAtiva: interna });
  const resposta = await lerConversas({ request: pedido('/api/conversas', { sessao }), env });
  assert.equal(resposta.status, 403);
});

test('sem sessao nao se lê nem se baixa nada', async () => {
  const { env, conversas } = await cenario();
  assert.equal((await lerConversas({ request: pedido('/api/conversas'), env })).status, 401);
  assert.equal((await baixarMidia({ request: pedido('/api/midia/1'), env, params: { id: '1' } })).status, 401);
  assert.ok(conversas.a);
});

test('arquivo da Maninho nao sai para gestor de cliente, nem por URL direta', async () => {
  const { env, conversas, cliente } = await cenario();
  await env.DB.prepare(
    `UPDATE hub_messages SET midia_tipo = 'audio', midia_chave = 'hub-midia/x.m4a', midia_mime = 'audio/mp4', midia_status = 'guardada'
      WHERE conversation_id = ?`
  ).bind(conversas.a).run();
  const mensagem = await env.DB.prepare(`SELECT id FROM hub_messages WHERE conversation_id = ?`).bind(conversas.a).first();

  const sessao = await criarSessao(env, { email: GESTOR_EXTERNO, empresaAtiva: cliente });
  const resposta = await baixarMidia({ request: pedido(`/api/midia/${mensagem.id}`, { sessao }), env, params: { id: String(mensagem.id) } });
  // Mesma resposta de "não existe": não confirmamos nem que o arquivo existe.
  assert.equal(resposta.status, 404);
});

// ──────────────────────────────────────────────
// Envio pela caixa do proprietário
// ──────────────────────────────────────────────

test('resposta usa o token e a conta daquela conversa', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk('mid-1')] });
  const sessao = await sessaoDoDono(env, interna);

  const resposta = await responder({
    request: pedido(`/api/conversas/${conversas.a}/mensagens`, { metodo: 'POST', corpo: { texto: 'Bom dia! Temos sim.' }, sessao }),
    env, params: { id: String(conversas.a) },
  });
  assert.equal(resposta.status, 200, JSON.stringify(await resposta.clone().json()));

  const chamada = env.chamadas.find(item => item.url.includes('/messages'));
  assert.equal(chamada.headers.Authorization, 'Bearer token-maninho');
  assert.ok(chamada.url.includes('/100/messages'), chamada.url);
  assert.deepEqual(JSON.parse(chamada.corpo), { recipient: { id: 'cliente-da-maninho' }, message: { text: 'Bom dia! Temos sim.' } });

  const gravada = await env.DB.prepare(`SELECT mid, status FROM hub_messages WHERE conversation_id = ? AND direcao = 'saida'`)
    .bind(conversas.a).first();
  assert.equal(gravada.mid, 'mid-1');
});

test('o segundo perfil da mesma autorizacao responde por si', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk()] });
  const sessao = await sessaoDoDono(env, interna);
  await responder({
    request: pedido(`/api/conversas/${conversas.a2}/mensagens`, { metodo: 'POST', corpo: { texto: 'oi' }, sessao }),
    env, params: { id: String(conversas.a2) },
  });
  const chamada = env.chamadas.find(item => item.url.includes('/messages'));
  assert.equal(chamada.headers.Authorization, 'Bearer token-maninho');
  assert.ok(chamada.url.includes('/101/messages'), chamada.url);
});

test('a caixa do dono nao mostra nem alcanca conversa de cliente', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk()] });
  const sessao = await sessaoDoDono(env, interna);

  const lista = await (await lerConversas({ request: pedido('/api/conversas', { sessao }), env })).json();
  assert.equal(lista.conversas.length, 2, 'só as duas da Maninho');
  assert.ok(!lista.conversas.some(c => c.id === conversas.b));

  // Perfil ligado que ainda não recebeu nada também vira aba; o desligado e o de outra empresa, não.
  const { username, ...base } = await env.DB.prepare('SELECT * FROM hub_ig_accounts WHERE company_id = ? LIMIT 1').bind(interna).first();
  const novo = { ...base, id: 990, ig_user_id: '990', username: 'perfil.sem.conversa' };
  for (const conta of [novo, { ...novo, id: 991, ig_user_id: '991', username: 'desligado', status: 'desconectado' }]) {
    await env.DB.prepare(`INSERT INTO hub_ig_accounts (${Object.keys(conta).join(', ')}) VALUES (${Object.keys(conta).map(() => '?').join(', ')})`).bind(...Object.values(conta)).run();
  }
  const { perfis } = await (await lerConversas({ request: pedido('/api/conversas', { sessao }), env })).json();
  assert.ok(perfis.some(p => p.username === 'perfil.sem.conversa'));
  assert.ok(!perfis.some(p => p.username === 'desligado'));
  const daEmpresa = await env.DB.prepare("SELECT COUNT(*) AS n FROM hub_ig_accounts WHERE company_id = ? AND status <> 'desconectado'").bind(interna).first();
  assert.equal(perfis.length, daEmpresa.n);

  const leitura = await lerMensagens({
    request: pedido(`/api/conversas/${conversas.b}/mensagens`, { sessao }),
    env, params: { id: String(conversas.b) },
  });
  const envio = await responder({
    request: pedido(`/api/conversas/${conversas.b}/mensagens`, { metodo: 'POST', corpo: { texto: 'não' }, sessao }),
    env, params: { id: String(conversas.b) },
  });
  assert.equal(leitura.status, 404);
  assert.equal(envio.status, 404);
  // Nenhuma chamada à Meta em nome do cliente — nem envio, nem com o token dele.
  // (Buscar o perfil dos contatos DA MANINHO é esperado e não conta.)
  assert.equal(env.chamadas.filter(c => c.url.includes('/messages')).length, 0);
  assert.equal(env.chamadas.filter(c => c.headers?.Authorization === 'Bearer token-cliente').length, 0);
});

test('filtro por perfil muda a lista, nunca o remetente', async () => {
  const { env, interna, conversas, contasA } = await cenario({ respostas: [envioOk()] });
  const sessao = await sessaoDoDono(env, interna);

  const filtrada = await (await lerConversas({
    request: pedido(`/api/conversas?perfil_id=${contasA[1]}`, { sessao }), env,
  })).json();
  assert.deepEqual(filtrada.conversas.map(c => c.id), [conversas.a2]);

  // Mesmo com o filtro no outro perfil, responder na conversa 'a' sai pelo 100.
  await responder({
    request: pedido(`/api/conversas/${conversas.a}/mensagens`, { metodo: 'POST', corpo: { texto: 'oi' }, sessao }),
    env, params: { id: String(conversas.a) },
  });
  assert.ok(env.chamadas.at(-1).url.includes('/100/messages'));
});

test('envio sem verificacao de origem e recusado', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk()] });
  const sessao = await sessaoDoDono(env, interna);
  const resposta = await responder({
    request: pedido(`/api/conversas/${conversas.a}/mensagens`, { metodo: 'POST', corpo: { texto: 'oi' }, sessao, comCsrf: false }),
    env, params: { id: String(conversas.a) },
  });
  assert.equal(resposta.status, 403);
  assert.equal(env.chamadas.length, 0);
});

test('fora da janela de 24 h o envio e bloqueado no servidor', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk()], horasDesdeAUltimaEntrada: 30 });
  const sessao = await sessaoDoDono(env, interna);
  const resposta = await responder({
    request: pedido(`/api/conversas/${conversas.a}/mensagens`, { metodo: 'POST', corpo: { texto: 'tarde demais' }, sessao }),
    env, params: { id: String(conversas.a) },
  });
  assert.equal(resposta.status, 409);
  assert.match((await resposta.json()).error, /janela de 24 h/i);
  assert.equal(env.chamadas.length, 0);
});

test('a lista avisa quando a janela fechou', async () => {
  const { env, interna } = await cenario({ horasDesdeAUltimaEntrada: 30 });
  const sessao = await sessaoDoDono(env, interna);
  const dados = await (await lerConversas({ request: pedido('/api/conversas', { sessao }), env })).json();
  for (const conversa of dados.conversas) {
    assert.equal(conversa.pode_responder, false);
    assert.match(conversa.motivo_bloqueio, /janela/i);
  }
});

test('texto acima do limite da Meta e recusado antes de sair', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk()] });
  const sessao = await sessaoDoDono(env, interna);
  const resposta = await responder({
    request: pedido(`/api/conversas/${conversas.a}/mensagens`, { metodo: 'POST', corpo: { texto: 'á'.repeat(600) }, sessao }),
    env, params: { id: String(conversas.a) },
  });
  assert.equal(resposta.status, 400);
  assert.equal(env.chamadas.length, 0);
});

test('token revogado pede reconexao e para as tentativas', async () => {
  const { env, interna, conversas } = await cenario({
    respostas: [{ teste: url => url.includes('/messages'), status: 401, corpo: { error: { message: 'Error validating access token', code: 190 } } }],
  });
  const sessao = await sessaoDoDono(env, interna);

  const resposta = await responder({
    request: pedido(`/api/conversas/${conversas.a}/mensagens`, { metodo: 'POST', corpo: { texto: 'oi' }, sessao }),
    env, params: { id: String(conversas.a) },
  });
  assert.equal(resposta.status, 409);

  const contas = await env.DB.prepare(`SELECT status FROM hub_ig_accounts WHERE company_id = ?`).bind(interna).all();
  assert.deepEqual(contas.results.map(l => l.status), ['reconexao_necessaria', 'reconexao_necessaria']);

  const chamadasAntes = env.chamadas.length;
  const segunda = await responder({
    request: pedido(`/api/conversas/${conversas.a}/mensagens`, { metodo: 'POST', corpo: { texto: 'de novo' }, sessao }),
    env, params: { id: String(conversas.a) },
  });
  assert.equal(segunda.status, 409);
  assert.equal(env.chamadas.length, chamadasAntes);
});

test('revogacao da Maninho nao mexe na autorizacao do cliente', async () => {
  const { env, interna, cliente, conversas } = await cenario({
    respostas: [{ teste: url => url.includes('/100/messages'), status: 401, corpo: { error: { code: 190, message: 'revogado' } } }],
  });
  const sessao = await sessaoDoDono(env, interna);
  await responder({ request: pedido(`/api/conversas/${conversas.a}/mensagens`, { metodo: 'POST', corpo: { texto: 'x' }, sessao }), env, params: { id: String(conversas.a) } });

  const doCliente = await env.DB.prepare(`SELECT status FROM hub_authorizations WHERE company_id = ?`).bind(cliente).first();
  assert.equal(doCliente.status, 'autorizado');
});

// ──────────────────────────────────────────────
// Paginação para trás (rolar para cima)
// ──────────────────────────────────────────────

test('a conversa abre nas mais recentes e carrega o resto ao subir', async () => {
  const { env, interna, conversas } = await cenario();
  const sessao = await sessaoDoDono(env, interna);
  for (let i = 1; i <= 60; i++) {
    await env.DB.prepare(
      `INSERT INTO hub_messages (conversation_id, direcao, mid, tipo, texto, status, ocorrido_em)
       VALUES (?, 'entrada', ?, 'texto', ?, 'recebida', datetime('now', ?))`
    ).bind(conversas.a, `m-${i}`, `mensagem ${i}`, `-${100 - i} minutes`).run();
  }

  const primeira = await (await lerMensagens({
    request: pedido(`/api/conversas/${conversas.a}/mensagens?limite=20`, { sessao }),
    env, params: { id: String(conversas.a) },
  })).json();
  assert.equal(primeira.mensagens.length, 20);
  assert.equal(primeira.tem_mais, true);
  assert.equal(primeira.mensagens.at(-1).texto, 'mensagem 60', 'abre no fim da conversa');

  const anteriores = await (await lerMensagens({
    request: pedido(`/api/conversas/${conversas.a}/mensagens?limite=20&antes_de=${primeira.mensagens[0].id}`, { sessao }),
    env, params: { id: String(conversas.a) },
  })).json();
  assert.equal(anteriores.mensagens.length, 20);
  assert.ok(anteriores.mensagens.at(-1).id < primeira.mensagens[0].id, 'vêm as de antes');
  assert.equal(anteriores.tem_mais, true);
});

test('rolar para tras nao zera as nao lidas', async () => {
  const { env, interna, conversas } = await cenario();
  const sessao = await sessaoDoDono(env, interna);
  await env.DB.prepare(`UPDATE hub_conversations SET nao_lidas = 5 WHERE id = ?`).bind(conversas.a).run();
  await lerMensagens({
    request: pedido(`/api/conversas/${conversas.a}/mensagens?antes_de=999999`, { sessao }),
    env, params: { id: String(conversas.a) },
  });
  const depois = await env.DB.prepare(`SELECT nao_lidas FROM hub_conversations WHERE id = ?`).bind(conversas.a).first();
  assert.equal(depois.nao_lidas, 5);
});

// ──────────────────────────────────────────────
// Ações por perfil
// ──────────────────────────────────────────────

test('testar conexao nao envia mensagem nenhuma', async () => {
  const { env, interna, contasA } = await cenario({
    respostas: [{ teste: url => url.includes('/subscribed_apps'), corpo: { data: [{ subscribed_fields: ['messages'] }] } }],
  });
  const sessao = await sessaoDoDono(env, interna);
  const resposta = await acaoPerfil({
    request: pedido('/api/integracoes/instagram/contas', { metodo: 'PUT', corpo: { conta_id: contasA[0], acao: 'testar' }, sessao }),
    env,
  });
  assert.equal(resposta.status, 200);
  assert.match((await resposta.json()).resultado, /Nenhuma mensagem foi enviada/i);
  assert.equal(env.chamadas.filter(item => item.url.includes('/messages')).length, 0);
});

test('desconectar um perfil preserva o outro da mesma autorizacao', async () => {
  const { env, interna, contasA } = await cenario();
  const sessao = await sessaoDoDono(env, interna);

  const primeira = await desconectar({
    request: pedido('/api/integracoes/instagram/contas', { metodo: 'DELETE', corpo: { conta_id: contasA[0] }, sessao }),
    env,
  });
  assert.equal((await primeira.json()).token_eliminado, false);
  const autorizacao = await env.DB.prepare(`SELECT token_cifra FROM hub_authorizations WHERE company_id = ?`).bind(interna).first();
  assert.ok(autorizacao.token_cifra.length > 10, 'sobrou perfil, o token continua');

  const segunda = await desconectar({
    request: pedido('/api/integracoes/instagram/contas', { metodo: 'DELETE', corpo: { conta_id: contasA[1] }, sessao }),
    env,
  });
  assert.equal((await segunda.json()).token_eliminado, true);
});

test('perfil oferecido e ainda nao vinculado aparece para escolher, mesmo ja havendo perfis', async () => {
  const { env, interna, contasA } = await cenario();
  const sessao = await sessaoDoDono(env, interna);
  const ja = await env.DB.prepare(`SELECT ig_user_id FROM hub_ig_accounts WHERE id = ?`).bind(contasA[0]).first();
  await env.DB.prepare(`UPDATE hub_authorizations SET perfis_oferecidos = ?`)
    .bind(JSON.stringify([{ id: ja.ig_user_id, username: 'ja_vinculado' }, { id: '999000111', username: 'perfil_novo' }])).run();
  const resposta = await lerPerfis({ request: pedido('/api/integracoes/instagram/contas', { sessao }), env });
  const dados = await resposta.json();
  assert.equal(resposta.status, 200);
  assert.deepEqual(dados.aguardando_confirmacao.flatMap(grupo => grupo.perfis.map(perfil => perfil.username)), ['perfil_novo']);
});

test('confirmar perfil so aceita o que a Meta ofereceu', async () => {
  const { env, interna } = await cenario();
  const sessao = await sessaoDoDono(env, interna);
  const autorizacao = await env.DB.prepare(`SELECT id FROM hub_authorizations WHERE company_id = ?`).bind(interna).first();
  await env.DB.prepare(`UPDATE hub_authorizations SET perfis_oferecidos = ? WHERE id = ?`)
    .bind(JSON.stringify([{ id: '555', username: 'oferecida' }]), autorizacao.id).run();

  const resposta = await confirmarPerfis({
    request: pedido('/api/integracoes/instagram/contas', {
      metodo: 'POST', corpo: { autorizacao_id: autorizacao.id, ig_user_ids: ['555', '666'] }, sessao,
    }),
    env,
  });
  const dados = await resposta.json();
  assert.equal(dados.vinculados, 1);
  assert.deepEqual(dados.recusados.map(item => item.ig_user_id), ['666']);
});

test('ninguem troca para uma empresa fora do seu acesso', async () => {
  const { env, interna, cliente } = await cenario();
  const sessao = await criarSessao(env, { email: GESTOR_EXTERNO, empresaAtiva: cliente });
  const resposta = await trocarEmpresaRota({ request: pedido('/api/empresas', { metodo: 'PUT', corpo: { empresa_id: interna }, sessao }), env });
  assert.equal(resposta.status, 403);
});

// ──────────────────────────────────────────────
// Janela (lógica pura)
// ──────────────────────────────────────────────

test('janela de resposta segue a regra da Meta', () => {
  const agora = Date.parse('2026-12-24T12:00:00Z');
  assert.equal(dentroDaJanela('2026-12-24 11:00:00', { agora }).permitido, true);
  assert.equal(dentroDaJanela('2026-12-23 13:00:00', { agora }).permitido, true);
  assert.equal(dentroDaJanela('2026-12-23 11:00:00', { agora }).permitido, false);
  assert.equal(dentroDaJanela('2026-12-20 11:00:00', { agora, horas: 168 }).permitido, true);
});

test('conversa que o cliente nunca iniciou nao pode receber resposta', () => {
  const resultado = dentroDaJanela(null);
  assert.equal(resultado.permitido, false);
  assert.match(resultado.motivo, /iniciada pelo cliente/i);
});
