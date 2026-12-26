// Conexão iniciada no CRM do cliente e isolamento entre empresas.
//
// Tudo contra o schema real (migrações 0022–0024) e com respostas da Meta
// simuladas. Nenhum teste toca a rede.

import test from 'node:test';
import assert from 'node:assert/strict';

import { onRequestPost as iniciar } from '../hub/functions/api/v1/instagram/conexoes/iniciar.js';
import { onRequestPost as resgatar } from '../hub/functions/api/v1/instagram/conexoes/resgatar.js';
import { onRequestPost as confirmar } from '../hub/functions/api/v1/instagram/conexoes/confirmar.js';
import { onRequestGet as abrirConexao } from '../hub/functions/conectar/[codigo].js';
import { onRequestGet as callback } from '../hub/functions/api/integracoes/instagram/callback.js';
import { onRequestGet as listarPerfis } from '../hub/functions/api/v1/instagram/perfis.js';
import { onRequestDelete as desconectarPerfil } from '../hub/functions/api/v1/instagram/perfis/[id].js';
import { onRequestPost as inscreverPerfil } from '../hub/functions/api/v1/instagram/perfis/[id]/inscrever.js';
import { onRequestGet as listarConversas } from '../hub/functions/api/v1/instagram/conversas.js';
import { onRequestGet as lerMensagens, onRequestPost as responder } from '../hub/functions/api/v1/instagram/conversas/[id]/mensagens.js';
import { onRequestGet as lerEventos } from '../hub/functions/api/v1/instagram/eventos.js';
import { onRequestPost as receberWebhook } from '../hub/functions/api/webhooks/meta/instagram.js';
import {
  ambienteDeTeste, assinar, configurarApp, cookieDaResposta, criarEmpresa, liberarExterno,
  criarInstalacao, pedidoCrm,
} from './helpers/hub-ambiente.mjs';

const SEGREDO_APP = 'segredo-de-teste-abcdef';
const VERIFICACAO = 'token-de-verificacao-teste';

// O simulador precisa distinguir um fluxo do outro: a troca do code casa pelo
// próprio code, e as consultas casam pelo token que a Meta devolveu. Sem isso,
// dois fluxos em paralelo pegariam a resposta um do outro.
function respostasDoLogin({ token, portfolio, contas, code = 'codigo-meta' }) {
  const comToken = (opcoes) => opcoes?.headers?.Authorization === `Bearer ${token}`;
  return [
    { teste: url => url.includes('/oauth/access_token') && url.includes(`code=${code}`), corpo: { access_token: token } },
    { teste: (url, opcoes) => url.includes('/me/assigned_instagram_accounts') && comToken(opcoes), corpo: { data: contas } },
    { teste: (url, opcoes) => /\/me\?/.test(url) && comToken(opcoes), corpo: { id: 'sistema', client_business_id: portfolio } },
  ];
}

/** Resposta de envio simulada, repetida quantas vezes o teste precisar. */
function respostasDeEnvio(quantidade = 3) {
  return Array.from({ length: quantidade }, (_, indice) => ({
    teste: url => url.includes('/messages'),
    corpo: { recipient_id: 'cliente', message_id: `new_ig_dm_item:${indice + 1}` },
  }));
}

const assinaturaOk = { teste: url => url.includes('/subscribed_apps'), corpo: { success: true } };

async function cenarioBase({ respostas = [] } = {}) {
  const env = ambienteDeTeste({ respostas });
  // Estes testes simulam a FUTURA liberação comercial, só aqui dentro: é a
  // única forma de provar o isolamento entre empresas. A trava desligada por
  // padrão é provada em test/hub-seguranca.test.js.
  liberarExterno(env);
  await configurarApp(env, { appSecret: SEGREDO_APP, verifyToken: VERIFICACAO });
  return env;
}

/** Leva a conexão do CRM até o retorno, devolvendo a referência opaca. */
async function ateOCallback(env, instalacao, { gestor = 'gestor-1', sessaoCrm = 'sessao-1', erroMeta = '', code = 'codigo-meta' } = {}) {
  const inicio = await iniciar({
    request: pedidoCrm('/api/v1/instagram/conexoes/iniciar', {
      metodo: 'POST', credencial: instalacao.credencial,
      corpo: { gestor_ref: gestor, sessao_ref: sessaoCrm },
    }),
    env,
  });
  const dadosInicio = await inicio.json();
  assert.equal(inicio.status, 200, JSON.stringify(dadosInicio));
  const codigo = new URL(dadosInicio.url).pathname.split('/').pop();

  const abertura = await abrirConexao({
    request: new Request(`https://hub.teste/conectar/${codigo}`),
    env, params: { codigo },
  });
  assert.equal(abertura.status, 302);
  const cookie = cookieDaResposta(abertura, 'mh_conexao');
  const state = new URL(abertura.headers.get('Location')).searchParams.get('state');

  const parametros = erroMeta ? `error=${erroMeta}&state=${state}` : `code=${code}&state=${state}`;
  const retorno = await callback({
    request: new Request(`https://hub.teste/api/integracoes/instagram/callback?${parametros}`, {
      headers: { Cookie: `mh_conexao=${encodeURIComponent(cookie)}` },
    }),
    env,
  });
  return { transacaoId: dadosInicio.transacao_id, retorno, cookie, state, codigo };
}

/** Caminho completo: inicia, autoriza, resgata e confirma os perfis. */
async function conectar(env, instalacao, { escolher, gestor = 'gestor-1', sessaoCrm = 'sessao-1', code = 'codigo-meta' } = {}) {
  const { retorno } = await ateOCallback(env, instalacao, { gestor, sessaoCrm, code });
  assert.equal(retorno.status, 302);
  const ref = new URL(retorno.headers.get('Location')).searchParams.get('ref');
  assert.ok(ref, 'o callback precisa devolver a referência opaca');

  const resgate = await resgatar({
    request: pedidoCrm('/api/v1/instagram/conexoes/resgatar', {
      metodo: 'POST', credencial: instalacao.credencial,
      corpo: { referencia: ref, gestor_ref: gestor, sessao_ref: sessaoCrm },
    }),
    env,
  });
  const dadosResgate = await resgate.json();
  assert.equal(resgate.status, 200, JSON.stringify(dadosResgate));

  const ids = escolher || dadosResgate.perfis.filter(p => p.disponivel).map(p => p.ig_user_id);
  const confirmacao = await confirmar({
    request: pedidoCrm('/api/v1/instagram/conexoes/confirmar', {
      metodo: 'POST', credencial: instalacao.credencial,
      corpo: { transacao_id: dadosResgate.transacao_id, ig_user_ids: ids },
    }),
    env,
  });
  return { resgate: dadosResgate, confirmacao, dadosConfirmacao: await confirmacao.json() };
}

async function entregarMensagem(env, { conta, cliente, mid, texto }) {
  const payload = JSON.stringify({
    object: 'instagram',
    entry: [{ id: conta, time: Date.now(), messaging: [{ sender: { id: cliente }, recipient: { id: conta }, timestamp: Date.now(), message: { mid, text: texto } }] }],
  });
  return receberWebhook({
    request: new Request('https://hub.teste/api/webhooks/meta/instagram', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': await assinar(SEGREDO_APP, payload) },
      body: payload,
    }),
    env,
  });
}

// ──────────────────────────────────────────────
// Credencial
// ──────────────────────────────────────────────

test('sem credencial a API recusa', async () => {
  const env = await cenarioBase();
  const resposta = await listarPerfis({ request: pedidoCrm('/api/v1/instagram/perfis'), env });
  assert.equal(resposta.status, 401);
  assert.equal((await resposta.json()).erro.codigo, 'credencial_ausente');
});

test('credencial inexistente e credencial revogada dao a mesma resposta', async () => {
  const env = await cenarioBase();
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });

  const inventada = await listarPerfis({ request: pedidoCrm('/api/v1/instagram/perfis', { credencial: 'mhi_naoexiste' }), env });
  await env.DB.prepare(`UPDATE hub_installations SET status = 'revogada' WHERE id = ?`).bind(instalacao.id).run();
  const revogada = await listarPerfis({ request: pedidoCrm('/api/v1/instagram/perfis', { credencial: instalacao.credencial }), env });

  assert.equal(inventada.status, 401);
  assert.equal(revogada.status, 401);
  assert.equal((await inventada.json()).erro.codigo, (await revogada.json()).erro.codigo);
});

test('instalacao suspensa e recusada com codigo proprio', async () => {
  const env = await cenarioBase();
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });
  await env.DB.prepare(`UPDATE hub_installations SET status = 'suspensa' WHERE id = ?`).bind(instalacao.id).run();

  const resposta = await listarPerfis({ request: pedidoCrm('/api/v1/instagram/perfis', { credencial: instalacao.credencial }), env });
  assert.equal(resposta.status, 403);
  assert.equal((await resposta.json()).erro.codigo, 'instalacao_suspensa');
});

test('credencial de outro ambiente nao opera', async () => {
  const env = await cenarioBase();
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  // O ponto é a DIVERGÊNCIA: a instalação nasce no ambiente oposto ao do Hub.
  const outroAmbiente = env.HUB_AMBIENTE === 'producao' ? 'teste' : 'producao';
  const instalacao = await criarInstalacao(env, { companyId: empresa, ambiente: outroAmbiente });

  const resposta = await listarPerfis({ request: pedidoCrm('/api/v1/instagram/perfis', { credencial: instalacao.credencial }), env });
  assert.equal(resposta.status, 403);
  assert.equal((await resposta.json()).erro.codigo, 'ambiente_incorreto');
});

// ──────────────────────────────────────────────
// Fluxo de conexão
// ──────────────────────────────────────────────

test('retorno nao cadastrado e recusado no inicio', async () => {
  const env = await cenarioBase();
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa, retornoUrl: 'https://crm.teste/retorno' });

  const resposta = await iniciar({
    request: pedidoCrm('/api/v1/instagram/conexoes/iniciar', {
      metodo: 'POST', credencial: instalacao.credencial,
      corpo: { gestor_ref: 'g', sessao_ref: 's', retorno_url: 'https://invasor.test/retorno' },
    }),
    env,
  });
  assert.equal(resposta.status, 400);
  assert.equal((await resposta.json()).erro.codigo, 'retorno_nao_autorizado');
  assert.equal(env.chamadas.length, 0);
});

test('o link de inicio so abre uma vez', async () => {
  const env = await cenarioBase();
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });

  const inicio = await (await iniciar({
    request: pedidoCrm('/api/v1/instagram/conexoes/iniciar', {
      metodo: 'POST', credencial: instalacao.credencial, corpo: { gestor_ref: 'g', sessao_ref: 's' },
    }),
    env,
  })).json();
  const codigo = new URL(inicio.url).pathname.split('/').pop();

  const primeira = await abrirConexao({ request: new Request(`https://hub.teste/conectar/${codigo}`), env, params: { codigo } });
  const segunda = await abrirConexao({ request: new Request(`https://hub.teste/conectar/${codigo}`), env, params: { codigo } });
  assert.equal(primeira.status, 302);
  assert.equal(segunda.status, 409);
});

test('link expirado nao abre', async () => {
  const env = await cenarioBase();
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });
  const inicio = await (await iniciar({
    request: pedidoCrm('/api/v1/instagram/conexoes/iniciar', { metodo: 'POST', credencial: instalacao.credencial, corpo: { gestor_ref: 'g', sessao_ref: 's' } }),
    env,
  })).json();
  await env.DB.prepare(`UPDATE hub_connect_transactions SET expira_em = datetime('now', '-1 minute')`).run();

  const codigo = new URL(inicio.url).pathname.split('/').pop();
  const resposta = await abrirConexao({ request: new Request(`https://hub.teste/conectar/${codigo}`), env, params: { codigo } });
  assert.equal(resposta.status, 410);
});

test('o retorno tem de vir do mesmo navegador', async () => {
  const env = await cenarioBase({
    respostas: respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '100', username: 'a' }] }),
  });
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });

  const inicio = await (await iniciar({
    request: pedidoCrm('/api/v1/instagram/conexoes/iniciar', { metodo: 'POST', credencial: instalacao.credencial, corpo: { gestor_ref: 'g', sessao_ref: 's' } }),
    env,
  })).json();
  const codigo = new URL(inicio.url).pathname.split('/').pop();
  const abertura = await abrirConexao({ request: new Request(`https://hub.teste/conectar/${codigo}`), env, params: { codigo } });
  const state = new URL(abertura.headers.get('Location')).searchParams.get('state');

  // Sem o cookie, ou com outro, o fluxo para antes de falar com a Meta.
  const resposta = await callback({
    request: new Request(`https://hub.teste/api/integracoes/instagram/callback?code=x&state=${state}`, {
      headers: { Cookie: 'mh_conexao=de-outro-navegador' },
    }),
    env,
  });
  assert.equal(resposta.status, 302);
  assert.match(resposta.headers.get('Location'), /motivo=navegador_diferente/);
  assert.equal(env.chamadas.length, 0, 'não pode trocar o code se o navegador não confere');
});

test('state repetido nao autoriza de novo', async () => {
  const env = await cenarioBase({
    respostas: respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '100', username: 'a' }] }),
  });
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });
  const { retorno, state, cookie } = await ateOCallback(env, instalacao);
  assert.match(retorno.headers.get('Location'), /conexao=ok/);

  const repetido = await callback({
    request: new Request(`https://hub.teste/api/integracoes/instagram/callback?code=x&state=${state}`, {
      headers: { Cookie: `mh_conexao=${encodeURIComponent(cookie)}` },
    }),
    env,
  });
  assert.match(repetido.headers.get('Location'), /motivo=state_reutilizado/);
});

test('cancelamento na Meta nao cria vinculo nenhum', async () => {
  const env = await cenarioBase();
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });

  const { retorno } = await ateOCallback(env, instalacao, { erroMeta: 'access_denied' });
  assert.match(retorno.headers.get('Location'), /conexao=cancelado/);
  const autorizacoes = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_authorizations`).first();
  assert.equal(autorizacoes.n, 0);
});

test('a referencia so serve para o CRM que iniciou', async () => {
  const env = await cenarioBase({
    respostas: respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '100', username: 'a' }] }),
  });
  const empresaA = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const empresaB = await criarEmpresa(env, 'Empresa B', 'empresa-b');
  const instalacaoA = await criarInstalacao(env, { companyId: empresaA });
  const instalacaoB = await criarInstalacao(env, { companyId: empresaB, retornoUrl: 'https://crm-b.teste/retorno' });

  const { retorno } = await ateOCallback(env, instalacaoA);
  const ref = new URL(retorno.headers.get('Location')).searchParams.get('ref');

  const roubo = await resgatar({
    request: pedidoCrm('/api/v1/instagram/conexoes/resgatar', {
      metodo: 'POST', credencial: instalacaoB.credencial,
      corpo: { referencia: ref, gestor_ref: 'gestor-1', sessao_ref: 'sessao-1' },
    }),
    env,
  });
  assert.equal(roubo.status, 409);
  assert.equal((await roubo.json()).erro.codigo, 'referencia_invalida');
});

test('a referencia so pode ser resgatada uma vez, pelo mesmo gestor', async () => {
  const env = await cenarioBase({
    respostas: respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '100', username: 'a' }] }),
  });
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });
  const { retorno } = await ateOCallback(env, instalacao);
  const ref = new URL(retorno.headers.get('Location')).searchParams.get('ref');

  const outroGestor = await resgatar({
    request: pedidoCrm('/api/v1/instagram/conexoes/resgatar', {
      metodo: 'POST', credencial: instalacao.credencial,
      corpo: { referencia: ref, gestor_ref: 'outro', sessao_ref: 'sessao-1' },
    }),
    env,
  });
  assert.equal(outroGestor.status, 409);

  const certo = await resgatar({
    request: pedidoCrm('/api/v1/instagram/conexoes/resgatar', {
      metodo: 'POST', credencial: instalacao.credencial,
      corpo: { referencia: ref, gestor_ref: 'gestor-1', sessao_ref: 'sessao-1' },
    }),
    env,
  });
  assert.equal(certo.status, 200);

  const repetido = await resgatar({
    request: pedidoCrm('/api/v1/instagram/conexoes/resgatar', {
      metodo: 'POST', credencial: instalacao.credencial,
      corpo: { referencia: ref, gestor_ref: 'gestor-1', sessao_ref: 'sessao-1' },
    }),
    env,
  });
  assert.equal(repetido.status, 409);
});

test('nenhum perfil vem marcado e so o escolhido e vinculado', async () => {
  const env = await cenarioBase({
    respostas: [
      ...respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '100', username: 'loja' }, { id: '101', username: 'suporte' }] }),
      assinaturaOk,
    ],
  });
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });

  const { resgate, dadosConfirmacao } = await conectar(env, instalacao, { escolher: ['100'] });
  assert.equal(resgate.perfis.length, 2);
  for (const perfil of resgate.perfis) assert.equal(perfil.ja_vinculado, false);

  assert.equal(dadosConfirmacao.perfis.length, 1);
  assert.equal(dadosConfirmacao.perfis[0].ig_user_id, '100');
  const contas = await env.DB.prepare(`SELECT ig_user_id FROM hub_ig_accounts`).all();
  assert.deepEqual(contas.results.map(l => l.ig_user_id), ['100']);
});

test('perfil fora da transacao e recusado', async () => {
  const env = await cenarioBase({
    respostas: respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '100', username: 'loja' }] }),
  });
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });
  const { retorno } = await ateOCallback(env, instalacao);
  const ref = new URL(retorno.headers.get('Location')).searchParams.get('ref');
  const resgate = await (await resgatar({
    request: pedidoCrm('/api/v1/instagram/conexoes/resgatar', {
      metodo: 'POST', credencial: instalacao.credencial,
      corpo: { referencia: ref, gestor_ref: 'gestor-1', sessao_ref: 'sessao-1' },
    }),
    env,
  })).json();

  const resposta = await confirmar({
    request: pedidoCrm('/api/v1/instagram/conexoes/confirmar', {
      metodo: 'POST', credencial: instalacao.credencial,
      corpo: { transacao_id: resgate.transacao_id, ig_user_ids: ['999'] },
    }),
    env,
  });
  assert.equal(resposta.status, 403);
  assert.equal((await resposta.json()).erro.codigo, 'perfil_nao_autorizado');
});

test('o mesmo perfil nao fica ativo em duas empresas', async () => {
  const env = await cenarioBase({
    respostas: [
      ...respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '999', username: 'disputada' }] }),
      assinaturaOk,
      ...respostasDoLogin({ token: 'token-B', portfolio: 'p-B', contas: [{ id: '999', username: 'disputada' }] }),
    ],
  });
  const empresaA = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const empresaB = await criarEmpresa(env, 'Empresa B', 'empresa-b');
  const instalacaoA = await criarInstalacao(env, { companyId: empresaA });
  const instalacaoB = await criarInstalacao(env, { companyId: empresaB, retornoUrl: 'https://crm-b.teste/retorno' });

  await conectar(env, instalacaoA);
  const segunda = await conectar(env, instalacaoB, { escolher: ['999'] });
  assert.equal(segunda.confirmacao.status, 409);
  const corpo = segunda.dadosConfirmacao;
  assert.equal(corpo.erro.codigo, 'perfil_em_outra_empresa');
  // E não revela de quem é.
  assert.doesNotMatch(JSON.stringify(corpo), /Empresa A|empresa-a/);

  const contas = await env.DB.prepare(`SELECT company_id FROM hub_ig_accounts WHERE status <> 'desconectado'`).all();
  assert.deepEqual(contas.results.map(l => l.company_id), [empresaA]);
});

test('duas empresas conectam em paralelo e os retornos chegam trocados', async () => {
  const env = await cenarioBase({
    respostas: [
      ...respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '100', username: 'conta-a' }], code: 'code-a' }),
      ...respostasDoLogin({ token: 'token-B', portfolio: 'p-B', contas: [{ id: '200', username: 'conta-b' }], code: 'code-b' }),
      assinaturaOk, assinaturaOk,
    ],
  });
  const empresaA = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const empresaB = await criarEmpresa(env, 'Empresa B', 'empresa-b');
  const instalacaoA = await criarInstalacao(env, { companyId: empresaA });
  const instalacaoB = await criarInstalacao(env, { companyId: empresaB, retornoUrl: 'https://crm-b.teste/retorno' });

  // As duas abas abrem o fluxo...
  const abrir = async (instalacao, gestor) => {
    const inicio = await (await iniciar({
      request: pedidoCrm('/api/v1/instagram/conexoes/iniciar', {
        metodo: 'POST', credencial: instalacao.credencial, corpo: { gestor_ref: gestor, sessao_ref: `s-${gestor}` },
      }),
      env,
    })).json();
    const codigo = new URL(inicio.url).pathname.split('/').pop();
    const abertura = await abrirConexao({ request: new Request(`https://hub.teste/conectar/${codigo}`), env, params: { codigo } });
    return {
      state: new URL(abertura.headers.get('Location')).searchParams.get('state'),
      cookie: cookieDaResposta(abertura, 'mh_conexao'),
    };
  };
  const fluxoA = await abrir(instalacaoA, 'gestor-a');
  const fluxoB = await abrir(instalacaoB, 'gestor-b');

  // ...e os retornos chegam na ordem inversa.
  const voltar = async (fluxo, code) => callback({
    request: new Request(`https://hub.teste/api/integracoes/instagram/callback?code=${code}&state=${fluxo.state}`, {
      headers: { Cookie: `mh_conexao=${encodeURIComponent(fluxo.cookie)}` },
    }),
    env,
  });
  const retornoB = await voltar(fluxoB, 'code-b');
  const retornoA = await voltar(fluxoA, 'code-a');

  assert.ok(new URL(retornoA.headers.get('Location')).href.startsWith('https://crm.teste/retorno'));
  assert.ok(new URL(retornoB.headers.get('Location')).href.startsWith('https://crm-b.teste/retorno'));

  const transacoes = await env.DB.prepare(
    `SELECT company_id, gestor_ref, client_business_id FROM hub_connect_transactions ORDER BY company_id`
  ).all();
  assert.deepEqual(transacoes.results.map(l => [l.company_id, l.gestor_ref, l.client_business_id]), [
    [empresaA, 'gestor-a', 'p-A'],
    [empresaB, 'gestor-b', 'p-B'],
  ]);
});

// ──────────────────────────────────────────────
// Isolamento entre empresas
// ──────────────────────────────────────────────

async function duasEmpresasConectadas() {
  const env = await cenarioBase({
    respostas: [
      ...respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '100', username: 'conta-a' }], code: 'code-a' }),
      assinaturaOk,
      ...respostasDoLogin({ token: 'token-B', portfolio: 'p-B', contas: [{ id: '200', username: 'conta-b' }], code: 'code-b' }),
      assinaturaOk,
      ...respostasDeEnvio(4),
    ],
  });
  const empresaA = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const empresaB = await criarEmpresa(env, 'Empresa B', 'empresa-b');
  const instalacaoA = await criarInstalacao(env, { companyId: empresaA });
  const instalacaoB = await criarInstalacao(env, { companyId: empresaB, retornoUrl: 'https://crm-b.teste/retorno' });
  await conectar(env, instalacaoA, { code: 'code-a' });
  await conectar(env, instalacaoB, { gestor: 'gestor-b', sessaoCrm: 'sessao-b', code: 'code-b' });
  return { env, empresaA, empresaB, instalacaoA, instalacaoB };
}

test('a credencial de A nao enxerga nem toca nada de B', async () => {
  const { env, instalacaoA, instalacaoB } = await duasEmpresasConectadas();

  // Cada uma vê só o próprio perfil.
  const perfisA = await (await listarPerfis({ request: pedidoCrm('/api/v1/instagram/perfis', { credencial: instalacaoA.credencial }), env })).json();
  const perfisB = await (await listarPerfis({ request: pedidoCrm('/api/v1/instagram/perfis', { credencial: instalacaoB.credencial }), env })).json();
  assert.deepEqual(perfisA.perfis.map(p => p.ig_user_id), ['100']);
  assert.deepEqual(perfisB.perfis.map(p => p.ig_user_id), ['200']);

  const contaDeB = perfisB.perfis[0].id;
  const chamadasAntes = env.chamadas.length;

  // A tenta tocar o perfil de B por id.
  const testar = await inscreverPerfil({ request: pedidoCrm(`/api/v1/instagram/perfis/${contaDeB}/inscrever`, { metodo: 'POST', credencial: instalacaoA.credencial }), env, params: { id: String(contaDeB) } });
  const apagar = await desconectarPerfil({ request: pedidoCrm(`/api/v1/instagram/perfis/${contaDeB}`, { metodo: 'DELETE', credencial: instalacaoA.credencial }), env, params: { id: String(contaDeB) } });
  assert.equal(testar.status, 404);
  assert.equal(apagar.status, 404);
  assert.equal(env.chamadas.length, chamadasAntes, 'nenhuma chamada à Meta em nome de B');

  // E o perfil de B continua ativo.
  const depois = await env.DB.prepare(`SELECT status FROM hub_ig_accounts WHERE ig_user_id = '200'`).first();
  assert.notEqual(depois.status, 'desconectado');
});

test('A nao le nem responde conversa de B, e vice-versa', async () => {
  const { env, instalacaoA, instalacaoB } = await duasEmpresasConectadas();
  await entregarMensagem(env, { conta: '200', cliente: 'cliente-b', mid: 'm-b', texto: 'oi da B' });

  const conversasB = await (await listarConversas({ request: pedidoCrm('/api/v1/instagram/conversas', { credencial: instalacaoB.credencial }), env })).json();
  assert.equal(conversasB.conversas.length, 1);
  const idDaConversaDeB = conversasB.conversas[0].id;

  const conversasA = await (await listarConversas({ request: pedidoCrm('/api/v1/instagram/conversas', { credencial: instalacaoA.credencial }), env })).json();
  assert.equal(conversasA.conversas.length, 0);

  const chamadasAntes = env.chamadas.length;
  const leitura = await lerMensagens({
    request: pedidoCrm(`/api/v1/instagram/conversas/${idDaConversaDeB}/mensagens`, { credencial: instalacaoA.credencial }),
    env, params: { id: String(idDaConversaDeB) },
  });
  const envio = await responder({
    request: pedidoCrm(`/api/v1/instagram/conversas/${idDaConversaDeB}/mensagens`, {
      metodo: 'POST', credencial: instalacaoA.credencial, corpo: { texto: 'invasão' },
    }),
    env, params: { id: String(idDaConversaDeB) },
  });
  assert.equal(leitura.status, 404);
  assert.equal(envio.status, 404);
  assert.equal(env.chamadas.length, chamadasAntes, 'não pode sair chamada à Meta em nome de B');
});

test('cada instalacao consome so os proprios eventos', async () => {
  const { env, instalacaoA, instalacaoB } = await duasEmpresasConectadas();
  await entregarMensagem(env, { conta: '100', cliente: 'cliente-a', mid: 'm-a', texto: 'para a A' });
  await entregarMensagem(env, { conta: '200', cliente: 'cliente-b', mid: 'm-b', texto: 'para a B' });

  const eventosA = await (await lerEventos({ request: pedidoCrm('/api/v1/instagram/eventos', { credencial: instalacaoA.credencial }), env })).json();
  const eventosB = await (await lerEventos({ request: pedidoCrm('/api/v1/instagram/eventos', { credencial: instalacaoB.credencial }), env })).json();

  const textosA = eventosA.eventos.filter(e => e.tipo === 'mensagem.recebida').map(e => e.dados.texto);
  const textosB = eventosB.eventos.filter(e => e.tipo === 'mensagem.recebida').map(e => e.dados.texto);
  assert.deepEqual(textosA, ['para a A']);
  assert.deepEqual(textosB, ['para a B']);
  // O cursor de uma não avança na fila da outra.
  assert.notEqual(eventosA.cursor, 0);
  assert.notEqual(eventosB.cursor, 0);
});

// ──────────────────────────────────────────────
// Operação: receber, responder, reconectar, desconectar
// ──────────────────────────────────────────────

test('o CRM recebe por evento e responde pelo perfil certo', async () => {
  const { env, instalacaoA } = await duasEmpresasConectadas();
  env.chamadas.length = 0;

  await entregarMensagem(env, { conta: '100', cliente: 'cliente-a', mid: 'entrada-1', texto: 'tem orçamento?' });

  const eventos = await (await lerEventos({ request: pedidoCrm('/api/v1/instagram/eventos', { credencial: instalacaoA.credencial }), env })).json();
  const recebida = eventos.eventos.find(e => e.tipo === 'mensagem.recebida');
  assert.ok(recebida, 'a mensagem tem de chegar como evento');
  assert.equal(recebida.dados.texto, 'tem orçamento?');
  assert.equal(recebida.dados.conta.ig_user_id, '100');

  const conversas = await (await listarConversas({ request: pedidoCrm('/api/v1/instagram/conversas', { credencial: instalacaoA.credencial }), env })).json();
  const conversaId = conversas.conversas[0].id;

  const envio = await responder({
    request: pedidoCrm(`/api/v1/instagram/conversas/${conversaId}/mensagens`, {
      metodo: 'POST', credencial: instalacaoA.credencial,
      corpo: { texto: 'Temos sim!' }, cabecalhos: { 'Idempotency-Key': 'chave-1' },
    }),
    env, params: { id: String(conversaId) },
  });
  assert.equal(envio.status, 200, JSON.stringify(await envio.clone().json()));

  const chamada = env.chamadas.find(item => item.url.includes('/messages'));
  assert.ok(chamada.url.includes('/100/messages'), chamada.url);
  assert.equal(chamada.headers.Authorization, 'Bearer token-A');
});

test('a chave de idempotencia impede o envio em duplicidade', async () => {
  const { env, instalacaoA } = await duasEmpresasConectadas();
  await entregarMensagem(env, { conta: '100', cliente: 'cliente-a', mid: 'e1', texto: 'oi' });
  const conversas = await (await listarConversas({ request: pedidoCrm('/api/v1/instagram/conversas', { credencial: instalacaoA.credencial }), env })).json();
  const conversaId = conversas.conversas[0].id;

  const pedir = () => responder({
    request: pedidoCrm(`/api/v1/instagram/conversas/${conversaId}/mensagens`, {
      metodo: 'POST', credencial: instalacaoA.credencial,
      corpo: { texto: 'Já respondo' }, cabecalhos: { 'Idempotency-Key': 'mesma-chave' },
    }),
    env, params: { id: String(conversaId) },
  });

  const primeira = await (await pedir()).json();
  const segunda = await (await pedir()).json();
  assert.equal(primeira.repetida, false);
  assert.equal(segunda.repetida, true);

  const saidas = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_messages WHERE direcao = 'saida'`).first();
  assert.equal(saidas.n, 1, 'a Meta não pode receber o mesmo envio duas vezes');
  assert.equal(env.chamadas.filter(c => c.url.includes('/messages')).length, 1);
});

test('empresa com CRM proprio nao guarda o texto, so a impressao', async () => {
  const { env, empresaA, instalacaoA } = await duasEmpresasConectadas();
  await env.DB.prepare(`UPDATE hub_companies SET retencao_mensagens = 'encaminhar' WHERE id = ?`).bind(empresaA).run();

  await entregarMensagem(env, { conta: '100', cliente: 'cliente-a', mid: 'sigilo-1', texto: 'dado do cliente' });

  const guardada = await env.DB.prepare(`SELECT texto, texto_hash FROM hub_messages WHERE mid = 'sigilo-1'`).first();
  assert.equal(guardada.texto, '', 'o Hub não pode guardar o conteúdo desta empresa');
  assert.match(guardada.texto_hash, /^[0-9a-f]{64}$/);

  // Mas o CRM recebe o conteúdo pelo evento.
  const eventos = await (await lerEventos({ request: pedidoCrm('/api/v1/instagram/eventos', { credencial: instalacaoA.credencial }), env })).json();
  const recebida = eventos.eventos.find(e => e.dados?.mid === 'sigilo-1');
  assert.equal(recebida.dados.texto, 'dado do cliente');

  // E a leitura pela API avisa que o texto não está aqui.
  const conversas = await (await listarConversas({ request: pedidoCrm('/api/v1/instagram/conversas', { credencial: instalacaoA.credencial }), env })).json();
  const leitura = await (await lerMensagens({
    request: pedidoCrm(`/api/v1/instagram/conversas/${conversas.conversas[0].id}/mensagens`, { credencial: instalacaoA.credencial }),
    env, params: { id: String(conversas.conversas[0].id) },
  })).json();
  assert.equal(leitura.texto_disponivel, false);
  assert.equal(leitura.mensagens[0].texto, '');
});

test('desconectar um perfil preserva os outros da mesma autorizacao', async () => {
  const env = await cenarioBase({
    respostas: [
      ...respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '100', username: 'loja' }, { id: '101', username: 'suporte' }] }),
      assinaturaOk, assinaturaOk,
    ],
  });
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });
  const { dadosConfirmacao } = await conectar(env, instalacao);
  assert.equal(dadosConfirmacao.perfis.length, 2);

  const primeiro = dadosConfirmacao.perfis[0].id;
  const resposta = await desconectarPerfil({
    request: pedidoCrm(`/api/v1/instagram/perfis/${primeiro}`, { metodo: 'DELETE', credencial: instalacao.credencial }),
    env, params: { id: String(primeiro) },
  });
  const corpo = await resposta.json();
  assert.equal(resposta.status, 200);
  assert.equal(corpo.token_eliminado, false, 'ainda sobra perfil, o token continua');

  const autorizacao = await env.DB.prepare(`SELECT token_cifra, status FROM hub_authorizations`).first();
  assert.ok(autorizacao.token_cifra.length > 10);
  assert.equal(autorizacao.status, 'autorizado');
});

test('webhook pendente pode ser reinscrito sem duplicar a conexao', async () => {
  const env = await cenarioBase({
    respostas: [
      ...respostasDoLogin({ token: 'token-A', portfolio: 'p-A', contas: [{ id: '100', username: 'loja' }] }),
      // Primeira inscrição falha…
      { teste: url => url.includes('/subscribed_apps'), status: 400, corpo: { error: { message: 'tente de novo', code: 2 } } },
      // …e a segunda dá certo.
      assinaturaOk,
    ],
  });
  const empresa = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const instalacao = await criarInstalacao(env, { companyId: empresa });
  const { dadosConfirmacao } = await conectar(env, instalacao);

  assert.equal(dadosConfirmacao.perfis[0].webhook, 'pendente');
  const contaId = dadosConfirmacao.perfis[0].id;

  const nova = await inscreverPerfil({
    request: pedidoCrm(`/api/v1/instagram/perfis/${contaId}/inscrever`, { metodo: 'POST', credencial: instalacao.credencial }),
    env, params: { id: String(contaId) },
  });
  const corpo = await nova.json();
  assert.equal(corpo.ok, true);
  assert.equal(corpo.webhook, 'assinado');

  // Não duplicou nem a autorização nem a conta.
  const contas = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_ig_accounts`).first();
  const autorizacoes = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_authorizations`).first();
  assert.equal(contas.n, 1);
  assert.equal(autorizacoes.n, 1);
});

test('reconectar nao apaga o historico ja recebido', async () => {
  const { env, instalacaoA } = await duasEmpresasConectadas();
  await entregarMensagem(env, { conta: '100', cliente: 'cliente-a', mid: 'antiga', texto: 'mensagem antiga' });

  // Mesma empresa, mesmo portfólio, novo login.
  env.chamadas.length = 0;
  env.enfileirar(
    respostasDoLogin({ token: 'token-A2', portfolio: 'p-A', contas: [{ id: '100', username: 'conta-a' }], code: 'code-reconexao' }),
    assinaturaOk,
  );
  await conectar(env, instalacaoA, { gestor: 'gestor-1', sessaoCrm: 'sessao-nova', code: 'code-reconexao' });

  const mensagens = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_messages WHERE mid = 'antiga'`).first();
  assert.equal(mensagens.n, 1, 'o histórico não pode sumir numa reconexão');
  const autorizacoes = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_authorizations`).first();
  assert.equal(autorizacoes.n, 2, 'uma por empresa; a de A foi reaproveitada');
});
