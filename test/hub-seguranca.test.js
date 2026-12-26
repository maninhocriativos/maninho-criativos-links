// Testes de aceite da segurança do Hub (documento Maninho-Hub-Seguranca-Meta).
//
// Dois ambientes, de propósito:
//   • trava LIGADA (padrão): nada externo passa, nem com credencial válida;
//   • trava desligada só aqui dentro: simula a futura liberação comercial,
//     para provar o isolamento entre empresas.
//
// Nenhum teste toca a rede: as respostas da Meta são simuladas.

import test from 'node:test';
import assert from 'node:assert/strict';

import { onRequestGet as lerPerfisCrm } from '../hub/functions/api/v1/instagram/perfis.js';
import { onRequestGet as lerEventosCrm } from '../hub/functions/api/v1/instagram/eventos.js';
import { onRequestGet as lerConversasCrm } from '../hub/functions/api/v1/instagram/conversas.js';
import { onRequestPost as responderCrm } from '../hub/functions/api/v1/instagram/conversas/[id]/mensagens.js';
import { onRequestPost as iniciarConexaoCrm } from '../hub/functions/api/v1/instagram/conexoes/iniciar.js';
import { onRequestDelete as desconectarCrm } from '../hub/functions/api/v1/instagram/perfis/[id].js';
import { onRequestPost as responderPainel } from '../hub/functions/api/conversas/[id]/mensagens.js';
import { onRequestGet as lerSeguranca, onRequestPost as acaoSeguranca } from '../hub/functions/api/plataforma/seguranca.js';
import { onRequestPost as criarInstalacaoRota } from '../hub/functions/api/plataforma/instalacoes.js';
import { externoLiberado, pausar } from '../hub/functions/api/_seguranca.js';
import {
  ambienteDeTeste, configurarApp, criarAutorizacao, criarEmpresa, criarInstalacao,
  criarSessao, liberarExterno, pedido, pedidoCrm, vincularUsuario,
} from './helpers/hub-ambiente.mjs';

const DONO = 'dono@maninho.test';

const envioOk = (mid = 'mid-da-meta') => ({
  teste: url => url.includes('/messages'),
  corpo: { recipient_id: 'cliente', message_id: mid },
});

/**
 * Empresa interna (caixa do dono) + uma empresa cliente com instalação de CRM.
 * `liberar` simula a futura abertura comercial.
 */
async function cenario({ respostas = [], liberar = false, horasDesdeAEntrada = 1 } = {}) {
  const env = ambienteDeTeste({ respostas });
  if (liberar) liberarExterno(env);
  await configurarApp(env);

  const interna = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  const cliente = await criarEmpresa(env, 'Cliente Externo', 'cliente-externo');
  await vincularUsuario(env, { companyId: interna, email: DONO, papel: 'gestor' });

  const a = await criarAutorizacao(env, {
    companyId: interna, portfolio: 'portfolio-maninho', token: 'token-maninho',
    contas: [{ id: '100', username: 'maninho1' }],
  });
  const b = await criarAutorizacao(env, {
    companyId: cliente, portfolio: 'portfolio-cliente', token: 'token-cliente',
    contas: [{ id: '200', username: 'cliente1' }],
  });
  const instalacao = await criarInstalacao(env, { companyId: cliente });

  const conversas = {};
  for (const [nome, contaId, empresaId, participante] of [
    ['interna', a.contaIds[0], interna, 'cliente-da-maninho'],
    ['externa', b.contaIds[0], cliente, 'cliente-do-cliente'],
  ]) {
    const linha = await env.DB.prepare(
      `INSERT INTO hub_conversations (ig_account_id, company_id, participante_id, ultima_mensagem_em, ultima_entrada_em)
       VALUES (?, ?, ?, datetime('now'), datetime('now', ?)) RETURNING id`
    ).bind(contaId, empresaId, participante, `-${horasDesdeAEntrada} hours`).first();
    conversas[nome] = linha.id;
    await env.DB.prepare(
      `INSERT INTO hub_messages (conversation_id, direcao, mid, tipo, texto, status, ocorrido_em)
       VALUES (?, 'entrada', ?, 'texto', 'Oi', 'recebida', datetime('now', ?))`
    ).bind(linha.id, `entrada-${nome}`, `-${horasDesdeAEntrada} hours`).run();
  }

  return { env, interna, cliente, instalacao, conversas, contaInterna: a.contaIds[0], contaExterna: b.contaIds[0] };
}

const sessaoDoDono = (env, empresaAtiva) => criarSessao(env, { email: DONO, papelPlataforma: 'plataforma', empresaAtiva });

// ──────────────────────────────────────────────
// 1. A trava externa
// ──────────────────────────────────────────────

test('integração externa nasce desligada, mesmo sem configuração nenhuma', async () => {
  const env = ambienteDeTeste({});
  const estado = await externoLiberado(env);
  assert.equal(estado.liberado, false);
  // Falta de configuração fecha a porta; nunca abre por omissão.
  assert.match(estado.motivo, /desligada/i);

  // Só a variável de ambiente não basta: a decisão no banco também é exigida.
  env.HUB_EXTERNO = 'ligado';
  env.HUB_AMBIENTE = 'producao';
  assert.equal((await externoLiberado(env)).liberado, false);
});

test('credencial válida não opera com a trava ativa — leitura, eventos e envio', async () => {
  const { env, instalacao, conversas } = await cenario();

  for (const [nome, rota, pedidoFeito] of [
    ['perfis', lerPerfisCrm, pedidoCrm('/api/v1/instagram/perfis', { credencial: instalacao.credencial })],
    ['eventos', lerEventosCrm, pedidoCrm('/api/v1/instagram/eventos', { credencial: instalacao.credencial })],
    ['conversas', lerConversasCrm, pedidoCrm('/api/v1/instagram/conversas', { credencial: instalacao.credencial })],
  ]) {
    const resposta = await rota({ request: pedidoFeito, env, params: {} });
    assert.equal(resposta.status, 403, `${nome} devia ser barrado`);
    assert.equal((await resposta.json()).erro.codigo, 'integracao_externa_desligada');
  }

  const envio = await responderCrm({
    request: pedidoCrm(`/api/v1/instagram/conversas/${conversas.externa}/mensagens`, {
      metodo: 'POST', corpo: { texto: 'oi' }, credencial: instalacao.credencial,
    }),
    env, params: { id: String(conversas.externa) },
  });
  assert.equal(envio.status, 403);
  // Nada saiu para a Meta.
  assert.equal(env.chamadas.filter(c => String(c.url).includes('/messages')).length, 0);
});

test('a trava alcança quem já tinha credencial antes dela subir', async () => {
  // A credencial é emitida com a trava desligada e usada depois de ligada:
  // a conferência é por chamada, não no começo da sessão.
  const { env, instalacao } = await cenario({ liberar: true });
  const antes = await lerPerfisCrm({ request: pedidoCrm('/api/v1/instagram/perfis', { credencial: instalacao.credencial }), env, params: {} });
  assert.equal(antes.status, 200);

  env.HUB_EXTERNO = 'desligado';
  const depois = await lerPerfisCrm({ request: pedidoCrm('/api/v1/instagram/perfis', { credencial: instalacao.credencial }), env, params: {} });
  assert.equal(depois.status, 403);
});

test('nova conexão externa é recusada com a trava ativa', async () => {
  const { env, instalacao } = await cenario();
  const resposta = await iniciarConexaoCrm({
    request: pedidoCrm('/api/v1/instagram/conexoes/iniciar', {
      metodo: 'POST', credencial: instalacao.credencial,
      corpo: { gestor_ref: 'gestor-1', sessao_ref: 'sessao-1' },
    }),
    env, params: {},
  });
  assert.equal(resposta.status, 403);
  const pendentes = await env.DB.prepare('SELECT COUNT(*) AS total FROM hub_connect_transactions').first();
  assert.equal(pendentes.total, 0, 'nenhuma transação de conexão foi criada');
});

test('emitir credencial para cliente é bloqueado com a trava ativa', async () => {
  const { env, cliente } = await cenario();
  const sessao = await sessaoDoDono(env);
  const resposta = await criarInstalacaoRota({
    request: pedido('/api/plataforma/instalacoes', {
      metodo: 'POST', sessao,
      corpo: { company_id: cliente, nome: 'CRM novo', retorno_url: 'https://crm.teste/retorno' },
    }),
    env,
  });
  assert.equal(resposta.status, 403);
});

test('revogar continua funcionando com a trava ativa', async () => {
  // Fechar a porta não pode prender ninguém dentro.
  const { env, instalacao, contaExterna } = await cenario();
  const resposta = await desconectarCrm({
    request: pedidoCrm(`/api/v1/instagram/perfis/${contaExterna}`, { metodo: 'DELETE', credencial: instalacao.credencial }),
    env, params: { id: String(contaExterna) },
  });
  assert.equal(resposta.status, 200);
  const conta = await env.DB.prepare('SELECT status FROM hub_ig_accounts WHERE id = ?').bind(contaExterna).first();
  assert.equal(conta.status, 'desconectado');
});

test('aprovação da Meta registrada não abre o acesso sozinha', async () => {
  // Ambiente de produção + variável ligada, mas sem a decisão gravada: fechado.
  const env = ambienteDeTeste({ ambiente: 'producao' });
  env.HUB_EXTERNO = 'ligado';
  assert.equal((await externoLiberado(env)).liberado, false);

  // E com a decisão gravada, mas o Hub ainda em teste: também fechado.
  const outro = ambienteDeTeste({});
  outro.HUB_EXTERNO = 'ligado';
  outro.DB.prepare(`UPDATE hub_flags SET valor = 'ligado' WHERE chave = 'integracao_externa'`).run();
  assert.equal((await externoLiberado(outro)).liberado, false);
});

// ──────────────────────────────────────────────
// 2. O uso interno segue funcionando
// ──────────────────────────────────────────────

test('o dono responde na caixa dele mesmo com a trava externa ativa', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk()] });
  const sessao = await sessaoDoDono(env, interna);
  const resposta = await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: 'claro!' } }),
    env, params: { id: String(conversas.interna) },
  });
  assert.equal(resposta.status, 200);
  assert.equal(env.chamadas.filter(c => String(c.url).includes('/messages')).length, 1);
});

test('configuração ausente do proprietário grita em vez de esvaziar a tela', async () => {
  // Foi o que derrubou a caixa em produção: ADMIN_EMAIL faltando no projeto.
  const { env, interna, conversas } = await cenario();
  delete env.ADMIN_EMAIL;
  const sessao = await sessaoDoDono(env, interna);
  const resposta = await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: 'oi' } }),
    env, params: { id: String(conversas.interna) },
  });
  assert.equal(resposta.status, 503);
  assert.match((await resposta.json()).error, /ADMIN_EMAIL/);
});

// ──────────────────────────────────────────────
// 3. A validação única de envio
// ──────────────────────────────────────────────

test('fora da janela de 24 h o envio é barrado no servidor', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk()], horasDesdeAEntrada: 30 });
  const sessao = await sessaoDoDono(env, interna);
  const resposta = await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: 'atrasado' } }),
    env, params: { id: String(conversas.interna) },
  });
  assert.equal(resposta.status, 409);
  assert.equal(env.chamadas.filter(c => String(c.url).includes('/messages')).length, 0);

  const barrados = await env.DB.prepare(`SELECT motivo FROM hub_envio_bloqueios`).all();
  assert.ok(barrados.results.some(l => l.motivo === 'janela_fechada'));
});

test('a resposta do atendente não renova a janela', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk('m1'), envioOk('m2')], horasDesdeAEntrada: 23.5 });
  const sessao = await sessaoDoDono(env, interna);

  const primeira = await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: 'primeira' } }),
    env, params: { id: String(conversas.interna) },
  });
  assert.equal(primeira.status, 200);

  // A saída não mexe em ultima_entrada_em: a janela segue contando da entrada.
  const conversa = await env.DB.prepare('SELECT ultima_entrada_em FROM hub_conversations WHERE id = ?')
    .bind(conversas.interna).first();
  const horas = (Date.now() - Date.parse(`${conversa.ultima_entrada_em.replace(' ', 'T')}Z`)) / 3_600_000;
  assert.ok(horas > 23, `a janela foi renovada indevidamente (${horas.toFixed(1)} h)`);
});

test('pausa por perfil barra o envio e não afeta outro perfil', async () => {
  const { env, interna, conversas, contaInterna } = await cenario({ respostas: [envioOk()] });
  const sessao = await sessaoDoDono(env, interna);
  await pausar(env, { escopo: 'perfil', referencia: contaInterna, motivo: 'teste', por: DONO });

  const resposta = await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: 'oi' } }),
    env, params: { id: String(conversas.interna) },
  });
  assert.equal(resposta.status, 409);
  assert.equal(env.chamadas.filter(c => String(c.url).includes('/messages')).length, 0);
});

test('pausa geral alcança qualquer envio, inclusive o do proprietário', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk()] });
  const sessao = await sessaoDoDono(env, interna);
  await pausar(env, { escopo: 'geral', motivo: 'emergência', por: DONO });

  const resposta = await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: 'oi' } }),
    env, params: { id: String(conversas.interna) },
  });
  assert.equal(resposta.status, 409);
  assert.match((await resposta.json()).error, /pausad/i);
});

test('liberar a pausa não dispara o acumulado: a validação roda de novo', async () => {
  const { env, interna, conversas } = await cenario({ respostas: [envioOk()], horasDesdeAEntrada: 30 });
  const sessao = await sessaoDoDono(env, interna);
  await pausar(env, { escopo: 'geral', motivo: 'emergência', por: DONO });
  const comPausa = await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: 'oi' } }),
    env, params: { id: String(conversas.interna) },
  });
  assert.equal(comPausa.status, 409);

  await acaoSeguranca({
    request: pedido('/api/plataforma/seguranca', { metodo: 'POST', sessao, corpo: { escopo: 'geral', acao: 'liberar' } }),
    env,
  });
  // A janela continua fechada: liberar a pausa não ressuscita envio vencido.
  const depois = await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: 'oi' } }),
    env, params: { id: String(conversas.interna) },
  });
  assert.equal(depois.status, 409);
  assert.equal(env.chamadas.filter(c => String(c.url).includes('/messages')).length, 0);
});

test('revogação no envio interrompe de vez, sem repetição infinita', async () => {
  const recusa = { teste: url => url.includes('/messages'), status: 400, corpo: { error: { code: 190, message: 'token revogado' } } };
  const { env, interna, conversas, contaInterna } = await cenario({ respostas: [recusa, recusa] });
  const sessao = await sessaoDoDono(env, interna);

  const primeira = await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: 'oi' } }),
    env, params: { id: String(conversas.interna) },
  });
  assert.notEqual(primeira.status, 200);

  const recuo = await env.DB.prepare('SELECT tentativas, definitivo FROM hub_envio_recuo WHERE ig_account_id = ?')
    .bind(contaInterna).first();
  assert.ok(recuo, 'a falha foi registrada');

  const antes = env.chamadas.filter(c => String(c.url).includes('/messages')).length;
  const segunda = await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: 'de novo' } }),
    env, params: { id: String(conversas.interna) },
  });
  assert.notEqual(segunda.status, 200);
  const depois = env.chamadas.filter(c => String(c.url).includes('/messages')).length;
  assert.equal(depois, antes, 'a segunda tentativa nem chegou à Meta');
});

test('o limite interno barra antes de a Meta reclamar', async () => {
  const respostas = Array.from({ length: 10 }, (_, i) => envioOk(`m${i}`));
  const { env, interna, conversas, contaInterna } = await cenario({ respostas });
  const sessao = await sessaoDoDono(env, interna);
  await env.DB.prepare(
    `INSERT INTO hub_envio_limites (escopo, referencia, por_minuto, por_hora, por_dia) VALUES ('perfil', ?, 2, 100, 100)`
  ).bind(contaInterna).run();

  const estados = [];
  for (let i = 0; i < 4; i += 1) {
    const r = await responderPainel({
      request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: `msg ${i}` } }),
      env, params: { id: String(conversas.interna) },
    });
    estados.push(r.status);
  }
  assert.deepEqual(estados.slice(0, 2), [200, 200]);
  assert.equal(estados[2], 429, 'a terceira passa do limite por minuto');
  assert.equal(env.chamadas.filter(c => String(c.url).includes('/messages')).length, 2);
});

// ──────────────────────────────────────────────
// 4. Isolamento (com a liberação simulada)
// ──────────────────────────────────────────────

test('cliente A não alcança conversa nem arquivo de outra empresa', async () => {
  const { env, instalacao, conversas } = await cenario({ liberar: true, respostas: [envioOk()] });

  // A instalação é da empresa cliente; a conversa 'interna' é da Maninho.
  const leitura = await responderCrm({
    request: pedidoCrm(`/api/v1/instagram/conversas/${conversas.interna}/mensagens`, {
      metodo: 'POST', corpo: { texto: 'invasão' }, credencial: instalacao.credencial,
    }),
    env, params: { id: String(conversas.interna) },
  });
  assert.equal(leitura.status, 404, 'não existe e é de outra empresa dão a mesma resposta');
  assert.equal(env.chamadas.filter(c => String(c.url).includes('/messages')).length, 0);
});

test('a Central de Segurança mostra o estado real, sem confundir vazio com travado', async () => {
  const { env } = await cenario();
  const sessao = await sessaoDoDono(env);
  const resposta = await lerSeguranca({ request: pedido('/api/plataforma/seguranca', { sessao }), env });
  assert.equal(resposta.status, 200);
  const dados = await resposta.json();

  assert.equal(dados.integracao_externa.liberada, false);
  assert.equal(dados.integracao_externa.variavel_ambiente, false);
  assert.equal(dados.integracao_externa.decisao_no_banco, 'desligado');
  // Uma coisa é não ter cliente; outra é a porta estar trancada.
  assert.equal(dados.clientes_externos.empresas_externas, 1);
  assert.equal(typeof dados.verificado_em, 'string');
});

test('a trilha de bloqueios não guarda texto de mensagem', async () => {
  const { env, interna, conversas } = await cenario({ horasDesdeAEntrada: 30 });
  const sessao = await sessaoDoDono(env, interna);
  const segredo = 'ESTE-TEXTO-NAO-PODE-APARECER';
  await responderPainel({
    request: pedido(`/api/conversas/${conversas.interna}/mensagens`, { metodo: 'POST', sessao, corpo: { texto: segredo } }),
    env, params: { id: String(conversas.interna) },
  });

  const linhas = await env.DB.prepare('SELECT * FROM hub_envio_bloqueios').all();
  assert.ok(linhas.results.length > 0);
  assert.ok(!JSON.stringify(linhas.results).includes(segredo), 'o texto da mensagem vazou para a trilha');
});
