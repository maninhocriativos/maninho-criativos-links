// Identidade do contato: IGSID → nome, @usuário e foto, com cache e recuo.

import test from 'node:test';
import assert from 'node:assert/strict';

import { atualizarPerfis, conversasPendentes, nomeDeExibicao, arrobaDeExibicao, MAX_TENTATIVAS } from '../hub/functions/api/_perfis.js';
import { onRequestGet as lerConversas } from '../hub/functions/api/conversas.js';
import {
  ambienteDeTeste, configurarApp, criarAutorizacao, criarEmpresa, criarSessao, pedido, vincularUsuario,
} from './helpers/hub-ambiente.mjs';

const GESTOR = 'dono@maninho.test';

function perfilOk({ igsid, nome = 'Ana Souza', username = 'anasouza', foto = 'https://scontent.cdninstagram.com/foto.jpg' }) {
  return {
    teste: url => url.includes(`/${igsid}?`) || url.includes(`/${igsid}`),
    corpo: { id: igsid, name: nome, username, profile_pic: foto },
  };
}

/** Uma empresa, uma conta, conversas sem perfil resolvido. */
async function cenario({ respostas = [], participantes = ['igsid-1'] } = {}) {
  const env = ambienteDeTeste({ respostas });
  await configurarApp(env);
  const empresaId = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  await vincularUsuario(env, { companyId: empresaId, email: GESTOR });
  const { contaIds } = await criarAutorizacao(env, {
    companyId: empresaId, portfolio: 'portfolio-A', token: 'token-da-A',
    contas: [{ id: '100', username: 'contaa' }],
  });
  const conversas = [];
  for (const participante of participantes) {
    const linha = await env.DB.prepare(
      `INSERT INTO hub_conversations (ig_account_id, company_id, participante_id, ultima_mensagem_em, ultima_entrada_em)
       VALUES (?, ?, ?, datetime('now'), datetime('now')) RETURNING id`
    ).bind(contaIds[0], empresaId, participante).first();
    conversas.push(linha.id);
  }
  return { env, empresaId, contaIds, conversas };
}

test('resolve o IGSID em nome, @usuario e foto', async () => {
  const { env, empresaId, conversas } = await cenario({ respostas: [perfilOk({ igsid: 'igsid-1' })] });

  const resultado = await atualizarPerfis(env, { companyId: empresaId, ambiente: 'teste', graphVersion: 'v27.0' });
  assert.deepEqual(resultado, { tentadas: 1, resolvidas: 1, falharam: 0 });

  const linha = await env.DB.prepare(
    `SELECT participante_nome, participante_username, participante_foto, perfil_tentativas, perfil_atualizado_em FROM hub_conversations WHERE id = ?`
  ).bind(conversas[0]).first();
  assert.equal(linha.participante_nome, 'Ana Souza');
  assert.equal(linha.participante_username, 'anasouza');
  assert.equal(linha.participante_foto, 'https://scontent.cdninstagram.com/foto.jpg');
  assert.equal(linha.perfil_tentativas, 0);
  assert.ok(linha.perfil_atualizado_em);

  // A consulta foi feita com o token daquela autorização.
  const chamada = env.chamadas.find(item => item.url.includes('igsid-1'));
  assert.equal(chamada.headers.Authorization, 'Bearer token-da-A');
  assert.ok(chamada.url.includes('fields=name%2Cusername%2Cprofile_pic'), chamada.url);
});

test('perfil ja resolvido e recente nao e consultado de novo', async () => {
  const { env, empresaId } = await cenario({ respostas: [perfilOk({ igsid: 'igsid-1' })] });
  await atualizarPerfis(env, { companyId: empresaId, ambiente: 'teste', graphVersion: 'v27.0' });
  const chamadasAntes = env.chamadas.length;

  const segunda = await atualizarPerfis(env, { companyId: empresaId, ambiente: 'teste', graphVersion: 'v27.0' });
  assert.deepEqual(segunda, { tentadas: 0, resolvidas: 0, falharam: 0 });
  assert.equal(env.chamadas.length, chamadasAntes, 'não pode bater na API de novo dentro da validade');
});

test('foto vencida e renovada, porque a URL da Meta expira', async () => {
  const { env, empresaId, conversas } = await cenario({
    respostas: [perfilOk({ igsid: 'igsid-1', foto: 'https://scontent.cdninstagram.com/nova.jpg' })],
  });
  await env.DB.prepare(
    `UPDATE hub_conversations SET participante_nome = 'Ana', participante_foto = 'https://antiga/x.jpg',
            perfil_atualizado_em = datetime('now', '-30 hours') WHERE id = ?`
  ).bind(conversas[0]).run();

  const resultado = await atualizarPerfis(env, { companyId: empresaId, ambiente: 'teste', graphVersion: 'v27.0' });
  assert.equal(resultado.resolvidas, 1);
  const linha = await env.DB.prepare(`SELECT participante_foto FROM hub_conversations WHERE id = ?`).bind(conversas[0]).first();
  assert.equal(linha.participante_foto, 'https://scontent.cdninstagram.com/nova.jpg');
});

test('falha da Meta conta tentativa, guarda o motivo e nao quebra a conversa', async () => {
  const { env, empresaId, conversas } = await cenario({
    respostas: [{ teste: url => url.includes('igsid-1'), status: 400, corpo: { error: { message: 'Unsupported get request', code: 100 } } }],
  });

  const resultado = await atualizarPerfis(env, { companyId: empresaId, ambiente: 'teste', graphVersion: 'v27.0' });
  assert.deepEqual(resultado, { tentadas: 1, resolvidas: 0, falharam: 1 });

  const linha = await env.DB.prepare(
    `SELECT participante_nome, perfil_tentativas, perfil_erro FROM hub_conversations WHERE id = ?`
  ).bind(conversas[0]).first();
  assert.equal(linha.participante_nome, '');
  assert.equal(linha.perfil_tentativas, 1);
  assert.match(linha.perfil_erro, /recusou|Unsupported/i);
});

test('depois do teto de tentativas, so tenta de novo passada uma semana', async () => {
  const { env, empresaId, conversas } = await cenario();
  await env.DB.prepare(
    `UPDATE hub_conversations SET perfil_tentativas = ?, perfil_atualizado_em = datetime('now', '-2 days') WHERE id = ?`
  ).bind(MAX_TENTATIVAS, conversas[0]).run();
  assert.equal((await conversasPendentes(env, { companyId: empresaId, ambiente: 'teste' })).length, 0);

  await env.DB.prepare(`UPDATE hub_conversations SET perfil_atualizado_em = datetime('now', '-8 days') WHERE id = ?`)
    .bind(conversas[0]).run();
  assert.equal((await conversasPendentes(env, { companyId: empresaId, ambiente: 'teste' })).length, 1);
});

test('conta desconectada ou precisando de reconexao fica de fora', async () => {
  const { env, empresaId } = await cenario();
  await env.DB.prepare(`UPDATE hub_ig_accounts SET status = 'reconexao_necessaria'`).run();
  assert.equal((await conversasPendentes(env, { companyId: empresaId, ambiente: 'teste' })).length, 0);
});

test('perfil de uma empresa nao e buscado com o token de outra', async () => {
  const env = ambienteDeTeste({
    respostas: [perfilOk({ igsid: 'igsid-A', nome: 'Cliente A' }), perfilOk({ igsid: 'igsid-B', nome: 'Cliente B' })],
  });
  await configurarApp(env);
  const empresaA = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const empresaB = await criarEmpresa(env, 'Empresa B', 'empresa-b');
  const a = await criarAutorizacao(env, { companyId: empresaA, portfolio: 'p-a', token: 'token-A', contas: [{ id: '100', username: 'a' }] });
  const b = await criarAutorizacao(env, { companyId: empresaB, portfolio: 'p-b', token: 'token-B', contas: [{ id: '200', username: 'b' }] });
  for (const [contaId, empresaId, participante] of [[a.contaIds[0], empresaA, 'igsid-A'], [b.contaIds[0], empresaB, 'igsid-B']]) {
    await env.DB.prepare(
      `INSERT INTO hub_conversations (ig_account_id, company_id, participante_id, ultima_mensagem_em) VALUES (?, ?, ?, datetime('now'))`
    ).bind(contaId, empresaId, participante).run();
  }

  await atualizarPerfis(env, { companyId: empresaA, ambiente: 'teste', graphVersion: 'v27.0' });
  // Só a conversa da empresa A foi tocada, e com o token dela.
  const chamadas = env.chamadas.filter(item => item.url.includes('igsid-'));
  assert.equal(chamadas.length, 1);
  assert.ok(chamadas[0].url.includes('igsid-A'));
  assert.equal(chamadas[0].headers.Authorization, 'Bearer token-A');

  const outra = await env.DB.prepare(`SELECT participante_nome FROM hub_conversations WHERE participante_id = 'igsid-B'`).first();
  assert.equal(outra.participante_nome, '');
});

test('duas conversas da mesma autorizacao usam o token decifrado uma vez', async () => {
  const { env, empresaId } = await cenario({
    participantes: ['igsid-1', 'igsid-2'],
    respostas: [perfilOk({ igsid: 'igsid-1' }), perfilOk({ igsid: 'igsid-2', nome: 'Bruno', username: 'bruno' })],
  });
  const resultado = await atualizarPerfis(env, { companyId: empresaId, ambiente: 'teste', graphVersion: 'v27.0' });
  assert.equal(resultado.resolvidas, 2);
  for (const chamada of env.chamadas.filter(c => c.url.includes('igsid-'))) assert.equal(chamada.headers.Authorization, 'Bearer token-da-A');
  // A foto é um endereço público já assinado: o token não vai junto.
  for (const chamada of env.chamadas.filter(c => c.url.includes('cdninstagram'))) assert.equal(chamada.headers.Authorization, undefined);
});

test('a caixa de entrada entrega o contato ja identificado', async () => {
  const { env, empresaId } = await cenario({ respostas: [perfilOk({ igsid: 'igsid-1' })] });
  const sessao = await criarSessao(env, { email: GESTOR, papelPlataforma: 'plataforma', empresaAtiva: empresaId });

  // A primeira leitura dispara a busca em segundo plano.
  await lerConversas({ request: pedido('/api/conversas', { sessao }), env });
  const dados = await (await lerConversas({ request: pedido('/api/conversas', { sessao }), env })).json();

  assert.equal(dados.conversas.length, 1);
  assert.equal(dados.conversas[0].contato.nome, 'Ana Souza');
  assert.equal(dados.conversas[0].contato.arroba, '@anasouza');
  assert.equal(dados.conversas[0].contato.identificado, true);
  assert.equal(dados.conversas[0].contato.foto, 'https://scontent.cdninstagram.com/foto.jpg');
});

test('sem perfil, a tela ainda tem um nome apresentavel', () => {
  assert.equal(nomeDeExibicao({ participante_nome: 'Ana', participante_username: 'ana' }), 'Ana');
  assert.equal(nomeDeExibicao({ participante_nome: '', participante_username: 'ana' }), '@ana');
  assert.equal(nomeDeExibicao({ participante_nome: '', participante_username: '' }), 'Contato do Instagram');
  assert.equal(arrobaDeExibicao({ participante_nome: 'Ana', participante_username: 'ana' }), '@ana');
  // Sem nome o @ já é o título: não repete embaixo.
  assert.equal(arrobaDeExibicao({ participante_nome: '', participante_username: 'ana' }), '');
});
