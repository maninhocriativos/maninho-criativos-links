// Webhook do Instagram: handshake, assinatura, idempotência e isolamento
// entre empresas.

import test from 'node:test';
import assert from 'node:assert/strict';

import { onRequestGet as verificar, onRequestPost as receber } from '../hub/functions/api/webhooks/meta/instagram.js';
import { normalizarEventos } from '../hub/functions/api/_meta.js';
import { hashDoTexto } from '../hub/functions/api/_eventos.js';
import {
  ambienteDeTeste, assinar, configurarApp, criarAutorizacao, criarEmpresa, vincularUsuario,
} from './helpers/hub-ambiente.mjs';

const SEGREDO = 'segredo-de-teste-abcdef';
const VERIFICACAO = 'token-de-verificacao-teste';

async function cenario() {
  const env = ambienteDeTeste();
  await configurarApp(env, { appSecret: SEGREDO, verifyToken: VERIFICACAO });
  const empresaA = await criarEmpresa(env, 'Empresa A', 'empresa-a');
  const empresaB = await criarEmpresa(env, 'Empresa B', 'empresa-b');
  await vincularUsuario(env, { companyId: empresaA, email: 'gestor@maninho.test' });
  await criarAutorizacao(env, {
    companyId: empresaA, portfolio: 'portfolio-A', token: 'token-A',
    contas: [{ id: '100', username: 'contaa', status: 'webhook_pendente' }],
  });
  await criarAutorizacao(env, {
    companyId: empresaB, portfolio: 'portfolio-B', token: 'token-B',
    contas: [{ id: '200', username: 'contab', status: 'ativo' }],
  });
  return { env, empresaA, empresaB };
}

function mensagemRecebida({ conta, cliente, mid, texto, timestamp = Date.now() }) {
  return {
    object: 'instagram',
    entry: [{
      id: conta,
      time: timestamp,
      messaging: [{
        sender: { id: cliente },
        recipient: { id: conta },
        timestamp,
        message: { mid, text: texto },
      }],
    }],
  };
}

async function postar(env, payload, { segredo = SEGREDO, assinatura = null } = {}) {
  const texto = JSON.stringify(payload);
  const cabecalho = assinatura === null ? await assinar(segredo, texto) : assinatura;
  const headers = { 'Content-Type': 'application/json' };
  if (cabecalho !== false) headers['X-Hub-Signature-256'] = cabecalho;
  return receber({
    request: new Request('https://hub.teste/api/webhooks/meta/instagram', { method: 'POST', headers, body: texto }),
    env,
  });
}

// ──────────────────────────────────────────────
// Handshake
// ──────────────────────────────────────────────

test('desafio valido volta como texto puro', async () => {
  const { env } = await cenario();
  const resposta = await verificar({
    request: new Request(`https://hub.teste/api/webhooks/meta/instagram?hub.mode=subscribe&hub.challenge=1158201444&hub.verify_token=${VERIFICACAO}`),
    env,
  });
  assert.equal(resposta.status, 200);
  assert.match(resposta.headers.get('Content-Type'), /text\/plain/);
  assert.equal(await resposta.text(), '1158201444');
});

test('token de verificacao errado e recusado sem devolver o desafio', async () => {
  const { env } = await cenario();
  const resposta = await verificar({
    request: new Request('https://hub.teste/api/webhooks/meta/instagram?hub.mode=subscribe&hub.challenge=123&hub.verify_token=errado'),
    env,
  });
  assert.equal(resposta.status, 403);
  assert.doesNotMatch(await resposta.text(), /123/);
});

test('modo diferente de subscribe e recusado', async () => {
  const { env } = await cenario();
  const resposta = await verificar({
    request: new Request(`https://hub.teste/api/webhooks/meta/instagram?hub.mode=unsubscribe&hub.challenge=123&hub.verify_token=${VERIFICACAO}`),
    env,
  });
  assert.equal(resposta.status, 403);
});

test('sem token cadastrado o handshake avisa indisponivel', async () => {
  const env = ambienteDeTeste();
  await configurarApp(env, { verifyToken: '' });
  const resposta = await verificar({
    request: new Request('https://hub.teste/api/webhooks/meta/instagram?hub.mode=subscribe&hub.challenge=1&hub.verify_token=qualquer'),
    env,
  });
  assert.equal(resposta.status, 503);
});

// ──────────────────────────────────────────────
// Assinatura
// ──────────────────────────────────────────────

test('assinatura invalida e recusada antes de interpretar o JSON', async () => {
  const { env } = await cenario();
  const resposta = await postar(env, mensagemRecebida({ conta: '100', cliente: 'cliente-1', mid: 'm1', texto: 'oi' }), {
    assinatura: 'sha256=' + 'a'.repeat(64),
  });
  assert.equal(resposta.status, 401);
  const mensagens = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_messages`).first();
  assert.equal(mensagens.n, 0);
});

test('assinatura ausente e recusada', async () => {
  const { env } = await cenario();
  const resposta = await postar(env, mensagemRecebida({ conta: '100', cliente: 'c', mid: 'm', texto: 'oi' }), { assinatura: false });
  assert.equal(resposta.status, 401);
});

test('assinatura de outro app secret e recusada', async () => {
  const { env } = await cenario();
  const resposta = await postar(env, mensagemRecebida({ conta: '100', cliente: 'c', mid: 'm', texto: 'oi' }), { segredo: 'outro-segredo' });
  assert.equal(resposta.status, 401);
});

test('sem app secret o webhook nao tenta validar', async () => {
  const env = ambienteDeTeste();
  await configurarApp(env, { appSecret: '' });
  const resposta = await postar(env, { object: 'instagram', entry: [] }, { segredo: 'qualquer' });
  assert.equal(resposta.status, 503);
});

// ──────────────────────────────────────────────
// Persistência
// ──────────────────────────────────────────────

test('mensagem valida vira conversa e ativa a conta', async () => {
  const { env, empresaA } = await cenario();
  const resposta = await postar(env, mensagemRecebida({ conta: '100', cliente: 'cliente-1', mid: 'mid-1', texto: 'Bom dia, tem orcamento?' }));
  assert.equal(resposta.status, 200);
  assert.equal(await resposta.text(), 'EVENT_RECEIVED');

  const conversa = await env.DB.prepare(`SELECT id, company_id, participante_id, nao_lidas, ultima_entrada_em FROM hub_conversations`).first();
  assert.equal(conversa.company_id, empresaA);
  assert.equal(conversa.participante_id, 'cliente-1');
  assert.equal(conversa.nao_lidas, 1);
  assert.ok(conversa.ultima_entrada_em);

  const mensagem = await env.DB.prepare(`SELECT direcao, texto, tipo, status, mid FROM hub_messages`).first();
  assert.equal(mensagem.direcao, 'entrada');
  assert.equal(mensagem.texto, 'Bom dia, tem orcamento?');
  assert.equal(mensagem.tipo, 'texto');
  assert.equal(mensagem.status, 'recebida');

  // 'webhook_pendente' vira 'ativo' quando a primeira mensagem chega de fato.
  const conta = await env.DB.prepare(`SELECT status, ultima_atividade_em FROM hub_ig_accounts WHERE ig_user_id = '100'`).first();
  assert.equal(conta.status, 'ativo');
  assert.ok(conta.ultima_atividade_em);
});

test('reenvio do mesmo evento nao duplica', async () => {
  const { env } = await cenario();
  const payload = mensagemRecebida({ conta: '100', cliente: 'cliente-1', mid: 'mid-repetido', texto: 'oi' });
  await postar(env, payload);
  await postar(env, payload);
  await postar(env, payload);

  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_messages`).first();
  assert.equal(total.n, 1);
  const conversa = await env.DB.prepare(`SELECT nao_lidas FROM hub_conversations`).first();
  assert.equal(conversa.nao_lidas, 1);
});

test('mensagens simultaneas para empresas diferentes nao se misturam', async () => {
  const { env, empresaA, empresaB } = await cenario();
  await postar(env, {
    object: 'instagram',
    entry: [
      { id: '100', time: Date.now(), messaging: [{ sender: { id: 'cliente-da-A' }, recipient: { id: '100' }, timestamp: Date.now(), message: { mid: 'mA', text: 'para a A' } }] },
      { id: '200', time: Date.now(), messaging: [{ sender: { id: 'cliente-da-B' }, recipient: { id: '200' }, timestamp: Date.now(), message: { mid: 'mB', text: 'para a B' } }] },
    ],
  });

  const linhas = await env.DB.prepare(
    `SELECT c.company_id, c.participante_id, m.texto
       FROM hub_messages m JOIN hub_conversations c ON c.id = m.conversation_id
      ORDER BY c.company_id`
  ).all();
  assert.deepEqual(linhas.results.map(l => [l.company_id, l.participante_id, l.texto]), [
    [empresaA, 'cliente-da-A', 'para a A'],
    [empresaB, 'cliente-da-B', 'para a B'],
  ]);
});

test('o mesmo mid em empresas diferentes nao bloqueia uma a outra', async () => {
  const { env } = await cenario();
  await postar(env, mensagemRecebida({ conta: '100', cliente: 'c1', mid: 'mid-igual', texto: 'A' }));
  await postar(env, mensagemRecebida({ conta: '200', cliente: 'c2', mid: 'mid-igual', texto: 'B' }));
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_messages`).first();
  assert.equal(total.n, 2);
});

test('eco com identificador DIFERENTE do envio nao duplica a mensagem', async () => {
  const { env } = await cenario();
  // Primeiro o cliente escreve, para a conversa existir.
  await postar(env, mensagemRecebida({ conta: '100', cliente: 'cliente-1', mid: 'entrada-1', texto: 'oi' }));
  const conversa = await env.DB.prepare(`SELECT id FROM hub_conversations`).first();
  // A resposta é gravada como o envio pelo painel faz: com o identificador que
  // a API devolve no POST e ainda sem eco.
  await env.DB.prepare(
    `INSERT INTO hub_messages (conversation_id, direcao, mid, tipo, texto, texto_hash, status, eco_confirmado)
     VALUES (?, 'saida', 'new_ig_dm_item:1:ABC', 'texto', 'Bom dia!', ?, 'enviada', 0)`
  ).bind(conversa.id, await hashDoTexto('Bom dia!')).run();

  // E então chega o eco — com OUTRO identificador, que é o que a Meta faz.
  await postar(env, {
    object: 'instagram',
    entry: [{
      id: '100', time: Date.now(),
      messaging: [{ sender: { id: '100' }, recipient: { id: 'cliente-1' }, timestamp: Date.now(), message: { mid: 'ig_dm_item:1:ABC', text: 'Bom dia!', is_echo: true } }],
    }],
  });

  const saidas = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_messages WHERE direcao = 'saida'`).first();
  assert.equal(saidas.n, 1, 'o eco tem de ser reconciliado, não virar linha nova');
  // E a linha guardada passa a ter o identificador do eco, já confirmada.
  const linha = await env.DB.prepare(`SELECT mid, eco_confirmado FROM hub_messages WHERE direcao = 'saida'`).first();
  assert.equal(linha.mid, 'ig_dm_item:1:ABC');
  assert.equal(linha.eco_confirmado, 1);
  // O eco não conta como mensagem não lida.
  const atualizada = await env.DB.prepare(`SELECT nao_lidas FROM hub_conversations WHERE id = ?`).bind(conversa.id).first();
  assert.equal(atualizada.nao_lidas, 1);
});

test('o eco so reconcilia uma mensagem por vez', async () => {
  const { env } = await cenario();
  await postar(env, mensagemRecebida({ conta: '100', cliente: 'cliente-1', mid: 'e1', texto: 'oi' }));
  const conversa = await env.DB.prepare(`SELECT id FROM hub_conversations`).first();
  // O atendente mandou o mesmo texto duas vezes.
  for (const mid of ['new:1', 'new:2']) {
    await env.DB.prepare(
      `INSERT INTO hub_messages (conversation_id, direcao, mid, tipo, texto, texto_hash, status, eco_confirmado)
       VALUES (?, 'saida', ?, 'texto', 'Já respondo', ?, 'enviada', 0)`
    ).bind(conversa.id, mid, await hashDoTexto('Já respondo')).run();
  }
  // Chegam os dois ecos, cada um com identificador próprio.
  for (const mid of ['eco:1', 'eco:2']) {
    await postar(env, {
      object: 'instagram',
      entry: [{ id: '100', messaging: [{ sender: { id: '100' }, recipient: { id: 'cliente-1' }, timestamp: Date.now(), message: { mid, text: 'Já respondo', is_echo: true } }] }],
    });
  }
  const saidas = await env.DB.prepare(`SELECT mid FROM hub_messages WHERE direcao = 'saida' ORDER BY id`).all();
  assert.equal(saidas.results.length, 2, 'duas mensagens enviadas continuam sendo duas');
  assert.deepEqual(saidas.results.map(l => l.mid), ['eco:1', 'eco:2']);
});

test('eco antigo demais nao se cola numa mensagem recente', async () => {
  const { env } = await cenario();
  await postar(env, mensagemRecebida({ conta: '100', cliente: 'cliente-1', mid: 'e1', texto: 'oi' }));
  const conversa = await env.DB.prepare(`SELECT id FROM hub_conversations`).first();
  await env.DB.prepare(
    `INSERT INTO hub_messages (conversation_id, direcao, mid, tipo, texto, texto_hash, status, eco_confirmado, ocorrido_em)
     VALUES (?, 'saida', 'antiga', 'texto', 'Obrigado!', ?, 'enviada', 0, datetime('now', '-3 hours'))`
  ).bind(conversa.id, await hashDoTexto('Obrigado!')).run();

  await postar(env, {
    object: 'instagram',
    entry: [{ id: '100', messaging: [{ sender: { id: '100' }, recipient: { id: 'cliente-1' }, timestamp: Date.now(), message: { mid: 'eco-novo', text: 'Obrigado!', is_echo: true } }] }],
  });

  const saidas = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_messages WHERE direcao = 'saida'`).first();
  assert.equal(saidas.n, 2, 'fora da janela de reconciliação, o eco é mensagem nova');
});

test('marcacao: so post do dono, so para a Manitinha, uma vez; falha de rede pede reenvio', async () => {
  const { env, empresaA } = await cenario(); const chamadas = []; let cai = false;
  await criarAutorizacao(env, { companyId: empresaA, portfolio: 'portfolio-M', token: 'token-M', contas: [{ id: '300', username: 'Manitinhaa', status: 'ativo' }] });
  env.FETCH = async url => {
    const u = new URL(url), f = u.searchParams.get('fields'); chamadas.push(f); if (cai) throw new Error('rede');
    if (f.includes('mentioned_comment')) return new Response(JSON.stringify({ mentioned_comment: { id: '90001', text: 'olha @manitinhaa' } }));
    return new Response(JSON.stringify({ mentioned_media: { id: '1', username: f.includes('70002') ? 'estranho' : 'tthisilva', caption: 'Dia bom com manitinhaa' } }));
  };
  const avisar = (conta, value) => postar(env, { object: 'instagram', entry: [{ id: conta, time: 1, changes: [{ field: 'mentions', value }] }] });
  const linhas = async () => (await env.DB.prepare('SELECT id, autor, texto, respondido FROM hub_comentarios ORDER BY id').all()).results.map(r => ({ ...r }));
  await avisar('100', { media_id: '70001' }); assert.equal(chamadas.length, 0);
  await avisar('300', { media_id: '70001' }); await avisar('300', { media_id: '70001' }); await avisar('300', { media_id: '70002' }); await avisar('300', { media_id: 'x){id}' });
  assert.deepEqual(await linhas(), [{ id: 'm_70001', autor: 'tthisilva', texto: 'Dia bom com manitinhaa', respondido: 0 }]); assert.equal(chamadas.length, 2);
  await avisar('300', { media_id: '70001', comment_id: '90001' }); assert.deepEqual((await linhas())[1], { id: 'm_70001_90001', autor: 'desconhecido', texto: 'olha @manitinhaa', respondido: 0 });
  cai = true; assert.equal((await avisar('300', { media_id: '70003' })).status, 500); cai = false; assert.equal((await avisar('300', { media_id: '70003' })).status, 200); assert.equal((await linhas()).length, 3);
  assert.equal((await env.DB.prepare('SELECT COUNT(*) n FROM hub_conversations').first()).n, 0);
});

test('conta desconhecida e ignorada sem quebrar o lote', async () => {
  const { env, empresaA } = await cenario();
  const resposta = await postar(env, {
    object: 'instagram',
    entry: [
      { id: '77777', time: Date.now(), messaging: [{ sender: { id: 'estranho' }, recipient: { id: '77777' }, timestamp: Date.now(), message: { mid: 'x1', text: 'nao e nosso' } }] },
      { id: '100', time: Date.now(), messaging: [{ sender: { id: 'cliente-1' }, recipient: { id: '100' }, timestamp: Date.now(), message: { mid: 'x2', text: 'este e nosso' } }] },
    ],
  });
  assert.equal(resposta.status, 200);
  const linhas = await env.DB.prepare(`SELECT texto FROM hub_messages`).all();
  assert.deepEqual(linhas.results.map(l => l.texto), ['este e nosso']);
  const conversa = await env.DB.prepare(`SELECT company_id FROM hub_conversations`).first();
  assert.equal(conversa.company_id, empresaA);
});

test('perfil desconectado nao quebra os demais do lote', async () => {
  const { env, empresaB } = await cenario();
  await env.DB.prepare(`UPDATE hub_ig_accounts SET status = 'desconectado' WHERE ig_user_id = '100'`).run();

  const resposta = await postar(env, {
    object: 'instagram',
    entry: [
      { id: '100', time: Date.now(), messaging: [{ sender: { id: 'c1' }, recipient: { id: '100' }, timestamp: Date.now(), message: { mid: 'd1', text: 'para a desconectada' } }] },
      { id: '200', time: Date.now(), messaging: [{ sender: { id: 'c2' }, recipient: { id: '200' }, timestamp: Date.now(), message: { mid: 'd2', text: 'para a ativa' } }] },
    ],
  });
  assert.equal(resposta.status, 200);
  const linhas = await env.DB.prepare(
    `SELECT c.company_id, m.texto FROM hub_messages m JOIN hub_conversations c ON c.id = m.conversation_id`
  ).all();
  assert.deepEqual(linhas.results.map(l => [l.company_id, l.texto]), [[empresaB, 'para a ativa']]);
});

test('imagem recebida e baixada da Meta e guardada no nosso armazenamento', async () => {
  const { env } = await cenario();
  // O download do anexo acontece logo depois de persistir a mensagem.
  env.enfileirar({ teste: url => url.includes('cdn.meta'), bytes: new Uint8Array([1, 2, 3, 4]).buffer, mime: 'image/jpeg' });
  await postar(env, {
    object: 'instagram',
    entry: [{
      id: '100', time: Date.now(),
      messaging: [{
        sender: { id: 'cliente-1' }, recipient: { id: '100' }, timestamp: Date.now(),
        message: { mid: 'anexo-1', attachments: [{ type: 'image', payload: { url: 'https://cdn.meta/foto.jpg' } }] },
      }],
    }],
  });
  const mensagem = await env.DB.prepare(`SELECT tipo, texto, midia_tipo, midia_status, midia_chave, midia_mime, midia_bytes, midia_origem FROM hub_messages`).first();
  assert.equal(mensagem.midia_tipo, 'imagem');
  assert.equal(mensagem.midia_status, 'guardada');
  assert.equal(mensagem.midia_mime, 'image/jpeg');
  assert.equal(mensagem.midia_bytes, 4);
  assert.equal(mensagem.texto, '');
  // A URL da Meta expira: depois de baixar, ela some do banco.
  assert.equal(mensagem.midia_origem, '');
  // E o arquivo está no nosso armazenamento.
  assert.ok(env.midiaGuardada.has(mensagem.midia_chave), 'o objeto tem de estar no R2');
});

test('download que falha nao derruba a mensagem, so marca a midia', async () => {
  const { env } = await cenario();
  env.enfileirar({ teste: url => url.includes('cdn.meta'), status: 403, corpo: {} });
  await postar(env, {
    object: 'instagram',
    entry: [{
      id: '100', time: Date.now(),
      messaging: [{
        sender: { id: 'cliente-1' }, recipient: { id: '100' }, timestamp: Date.now(),
        message: { mid: 'audio-1', attachments: [{ type: 'audio', payload: { url: 'https://cdn.meta/voz.m4a' } }] },
      }],
    }],
  });
  const mensagem = await env.DB.prepare(`SELECT midia_tipo, midia_status, midia_erro FROM hub_messages WHERE mid = 'audio-1'`).first();
  assert.equal(mensagem.midia_tipo, 'audio');
  assert.equal(mensagem.midia_status, 'falhou');
  assert.ok(mensagem.midia_erro.length > 0);
  // A mensagem continua lá: a falha é do arquivo, não do evento.
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_messages WHERE mid = 'audio-1'`).first();
  assert.equal(total.n, 1);
});

test('story em que marcam o perfil: fica o aviso e o link, nunca uma copia', async () => {
  const { env } = await cenario();
  await postar(env, {
    object: 'instagram',
    entry: [{
      id: '100', time: Date.now(),
      messaging: [{
        sender: { id: 'cliente-1' }, recipient: { id: '100' }, timestamp: Date.now(),
        message: { mid: 'story-1', attachments: [{ type: 'story_mention', payload: { url: 'https://cdn.meta/story' } }] },
      }],
    }],
  });
  const mensagem = await env.DB.prepare(`SELECT tipo, midia_tipo, aviso, midia_link, midia_chave FROM hub_messages`).first();
  assert.equal(mensagem.tipo, 'anexo_nao_suportado');
  assert.equal(mensagem.midia_tipo, '');
  assert.match(mensagem.aviso, /story/i);
  assert.equal(mensagem.midia_link, 'https://cdn.meta/story');
  assert.equal(mensagem.midia_chave, '');
  assert.ok(!env.chamadas.some(c => c.url.includes('cdn.meta')), 'a midia do story nao pode ser baixada');
});

test('legenda com imagem preserva o texto', async () => {
  const { env } = await cenario();
  await postar(env, {
    object: 'instagram',
    entry: [{
      id: '100', time: Date.now(),
      messaging: [{
        sender: { id: 'cliente-1' }, recipient: { id: '100' }, timestamp: Date.now(),
        message: { mid: 'foto-legenda', text: 'olha isso', attachments: [{ type: 'image', payload: { url: 'https://cdn.meta/f.jpg' } }] },
      }],
    }],
  });
  const mensagem = await env.DB.prepare(`SELECT texto, midia_tipo FROM hub_messages`).first();
  assert.equal(mensagem.texto, 'olha isso');
  assert.equal(mensagem.midia_tipo, 'imagem');
});

test('payload de outro objeto e ignorado', async () => {
  const { env } = await cenario();
  const resposta = await postar(env, { object: 'page', entry: [{ id: '100', messaging: [{ message: { mid: 'p1', text: 'x' } }] }] });
  assert.equal(resposta.status, 200);
  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM hub_messages`).first();
  assert.equal(total.n, 0);
});

// ──────────────────────────────────────────────
// Normalização (lógica pura)
// ──────────────────────────────────────────────

test('normaliza a forma messaging e a forma changes', () => {
  const porMessaging = normalizarEventos(mensagemRecebida({ conta: '100', cliente: 'c1', mid: 'm1', texto: 'oi' }));
  assert.equal(porMessaging.length, 1);
  assert.equal(porMessaging[0].igUserId, '100');
  assert.equal(porMessaging[0].participanteId, 'c1');
  assert.equal(porMessaging[0].direcao, 'entrada');

  // Forma genérica do Login Unificado.
  const porChanges = normalizarEventos({
    object: 'instagram',
    entry: [{
      id: '100', time: Date.now(),
      changes: [{ field: 'messages', value: { sender: { id: 'c2' }, recipient: { id: '100' }, timestamp: Date.now(), message: { mid: 'm2', text: 'ola' } } }],
    }],
  });
  assert.equal(porChanges.length, 1);
  assert.equal(porChanges[0].igUserId, '100');
  assert.equal(porChanges[0].participanteId, 'c2');
  assert.equal(porChanges[0].texto, 'ola');
});

test('eco inverte quem e a conta profissional', () => {
  const [evento] = normalizarEventos({
    object: 'instagram',
    entry: [{ id: '100', messaging: [{ sender: { id: '100' }, recipient: { id: 'cliente-9' }, timestamp: Date.now(), message: { mid: 'e1', text: 'oi', is_echo: true } }] }],
  });
  assert.equal(evento.igUserId, '100');
  assert.equal(evento.participanteId, 'cliente-9');
  assert.equal(evento.direcao, 'saida');
});

test('mensagem sem mid e descartada', () => {
  assert.equal(normalizarEventos({
    object: 'instagram',
    entry: [{ id: '100', messaging: [{ sender: { id: 'c' }, recipient: { id: '100' }, message: { text: 'sem mid' } }] }],
  }).length, 0);
});

test('evento sem objeto message vira evento nao suportado', () => {
  const [evento] = normalizarEventos({
    object: 'instagram',
    entry: [{ id: '100', messaging: [{ sender: { id: 'c' }, recipient: { id: '100' }, timestamp: 1700000000000, reaction: { emoji: '❤' } }] }],
  });
  assert.equal(evento.tipo, 'evento_nao_suportado');
  assert.match(evento.aviso, /sem suporte/i);
});

const comMensagem = message => ({ object: 'instagram', entry: [{ id: '100', time: Date.now(), messaging: [{ sender: { id: 'cliente-1' }, recipient: { id: '100' }, timestamp: Date.now(), message }] }] });
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).buffer, PDF = new TextEncoder().encode('%PDF-1.7 conteudo').buffer;

test('varios anexos numa mensagem viram varias, cada um com o tipo que o arquivo tem de verdade', async () => {
  const { env } = await cenario();
  env.enfileirar({ teste: u => u.includes('/a'), bytes: PNG, mime: 'application/octet-stream' }, { teste: u => u.includes('/b'), bytes: PDF, mime: 'application/octet-stream' });
  await postar(env, comMensagem({ mid: 'dois', attachments: [{ type: 'image', payload: { url: 'https://cdn.meta/a' } }, { type: 'file', payload: { url: 'https://cdn.meta/b' } }] }));
  const { results } = await env.DB.prepare('SELECT midia_tipo, midia_mime, midia_status FROM hub_messages ORDER BY id').all();
  assert.deepEqual(results.map(r => ({ ...r })), [{ midia_tipo: 'imagem', midia_mime: 'image/png', midia_status: 'guardada' }, { midia_tipo: 'arquivo', midia_mime: 'application/pdf', midia_status: 'guardada' }]);
});

test('pagina no lugar do arquivo nao entra como video; o token so segue para servidor da Meta que o exija', async () => {
  const { env } = await cenario();
  const pagina = { teste: u => u.includes('/v'), bytes: new TextEncoder().encode('<!DOCTYPE html><html></html>').buffer, mime: 'text/html' };
  env.enfileirar(pagina, pagina);
  await postar(env, comMensagem({ mid: 'v', attachments: [{ type: 'video', payload: { url: 'https://cdn.meta/v' } }] }));
  assert.equal((await env.DB.prepare('SELECT midia_status FROM hub_messages').first()).midia_status, 'falhou');
  assert.ok(env.chamadas.filter(c => c.url.includes('cdn.meta')).every(c => !c.headers.Authorization));
});

test('mensagem apagada por quem enviou: texto e arquivo somem', async () => {
  const { env } = await cenario();
  env.enfileirar({ teste: u => u.includes('/a'), bytes: PNG, mime: 'image/png' });
  await postar(env, comMensagem({ mid: 'x', text: 'segredo', attachments: [{ type: 'image', payload: { url: 'https://cdn.meta/a' } }] }));
  assert.equal([...env.midiaGuardada.keys()].filter(k => !k.endsWith('/perfil')).length, 1);
  await postar(env, comMensagem({ mid: 'x', is_deleted: true }));
  const m = await env.DB.prepare('SELECT texto, midia_tipo, midia_chave, aviso FROM hub_messages').first();
  assert.equal(m.texto + m.midia_tipo + m.midia_chave, ''); assert.match(m.aviso, /apagada/i);
  assert.equal([...env.midiaGuardada.keys()].filter(k => !k.endsWith('/perfil')).length, 0);
});

test('publicacao compartilhada guarda so o link; o nome de quem escreve chega junto com a mensagem', async () => {
  const { env } = await cenario();
  env.enfileirar({ teste: u => u.includes('/cliente-1'), corpo: { id: 'cliente-1', name: 'Ana', username: 'ana', profile_pic: 'https://scontent.cdninstagram.com/f.jpg' } }, { teste: u => u.includes('/f.jpg'), bytes: PNG, mime: 'image/png' });
  await postar(env, comMensagem({ mid: 'r', attachments: [{ type: 'ig_reel', payload: { url: 'https://cdn.meta/reel', title: 'Bastidores' } }] }));
  const m = await env.DB.prepare('SELECT midia_tipo, midia_link, midia_nome FROM hub_messages').first();
  assert.deepEqual({ ...m }, { midia_tipo: '', midia_link: 'https://cdn.meta/reel', midia_nome: 'Bastidores' });
  const c = await env.DB.prepare('SELECT participante_nome AS nome, foto_chave FROM hub_conversations').first();
  assert.equal(c.nome, 'Ana'); assert.ok(env.midiaGuardada.has(c.foto_chave));
});
