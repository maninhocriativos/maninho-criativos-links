// Pedidos da Manitinha ao Hub: responder o Direct, ver e publicar fotos. As respostas da Meta são simuladas.
import test from 'node:test';
import assert from 'node:assert/strict';

import { onRequestPost as rota } from '../hub/functions/api/interno/pedido.js';
import { executarPedido } from '../hub/functions/api/_pedidos.js';
import { ambienteDeTeste, configurarApp, criarAutorizacao, criarEmpresa } from './helpers/hub-ambiente.mjs';

const esperar = async () => {};
async function cenario(meta) {
  const env = ambienteDeTeste();
  const chamadas = [];
  env.FETCH = async (url, opcoes = {}) => {
    const u = new URL(url), c = { metodo: opcoes.method || 'GET', caminho: u.pathname.replace(/^\/v[\d.]+/, ''), params: Object.fromEntries(u.searchParams), corpo: opcoes.body ? JSON.parse(opcoes.body) : null };
    chamadas.push(c);
    const r = meta(c, chamadas);
    return new Response(JSON.stringify(r.corpo ?? r), { status: r.status || 200 });
  };
  await configurarApp(env);
  const interna = (await env.DB.prepare("SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'").first()).id;
  const cliente = await criarEmpresa(env, 'Cliente Externo', 'cliente-externo');
  const a = await criarAutorizacao(env, { companyId: interna, portfolio: 'p', token: 'token-maninho', contas: [{ id: '100', username: 'maninhocriativos' }, { id: '101', username: 'thiagosilvaaut' }] });
  await criarAutorizacao(env, { companyId: cliente, portfolio: 'q', token: 'token-cliente', contas: [{ id: '200', username: 'manitinhaa' }] });
  const conversa = async (conta, horas = 1) => (await env.DB.prepare("INSERT INTO hub_conversations (ig_account_id, company_id, participante_id, ultima_entrada_em) VALUES (?, ?, ?, datetime('now', ?)) RETURNING id").bind(conta, interna, `pessoa-${conta}`, `-${horas} hours`).first()).id;
  let n = 0;
  const pedir = async (tipo, perfil, dados, idade = 0) => {
    const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
    await env.DB.prepare("INSERT INTO hub_pedidos (id, tipo, perfil, dados, criado_em) VALUES (?, ?, ?, ?, datetime('now', ?))").bind(id, tipo, perfil, JSON.stringify(dados), `-${idade} minutes`).run();
    return id;
  };
  const ver = id => env.DB.prepare('SELECT * FROM hub_pedidos WHERE id = ?').bind(id).first();
  return { env, chamadas, contas: a.contaIds, conversa, pedir, ver };
}
const post = corpo => new Request('https://hub.teste/api/interno/pedido', { method: 'POST', body: JSON.stringify(corpo) });

test('direct: envia uma vez pela conversa certa, e a rota não devolve conteúdo', async () => {
  const c = await cenario(() => ({ message_id: 'm1' }));
  const id = await c.pedir('direct', 'maninhocriativos', { conversa_id: await c.conversa(c.contas[0]), texto: 'Oi!' });
  for (let i = 0; i < 2; i++) assert.deepEqual(await (await rota({ request: post({ id }), env: c.env })).json(), { ok: true });
  assert.equal(c.chamadas.length, 1);
  assert.equal(c.chamadas[0].caminho, '/100/messages');
  assert.deepEqual(c.chamadas[0].corpo, { recipient: { id: `pessoa-${c.contas[0]}` }, message: { text: 'Oi!' } });
  const p = await c.ver(id);
  assert.equal(p.situacao, 'feito'); assert.ok(JSON.parse(p.resultado).mensagem_id > 0);
});

test('perfil fora da lista, de outra empresa, conversa de outro perfil, janela fechada, pedido velho ou id ruim: nada sai', async () => {
  const c = await cenario(() => ({ message_id: 'm1' }));
  const minha = await c.conversa(c.contas[0], 30), outra = await c.conversa(c.contas[1]);
  for (const [perfil, conversa_id, erro] of [['thiagosilvaaut', outra, /não é cuidado/], ['manitinhaa', minha, /não está conectado/], ['maninhocriativos', outra, /não encontrada/], ['maninhocriativos', minha, /24 h/]]) {
    const id = await c.pedir('direct', perfil, { conversa_id, texto: 'Oi' });
    assert.equal(await executarPedido(c.env, id, { esperar }), 'erro'); assert.match((await c.ver(id)).erro, erro);
  }
  assert.equal(await executarPedido(c.env, await c.pedir('direct', 'maninhocriativos', { conversa_id: outra, texto: 'Oi' }, 11), { esperar }), null);
  assert.equal((await rota({ request: post({ id: 'x' }), env: c.env })).status, 400);
  assert.equal(c.chamadas.length, 0);
});

test('resposta escrita por uma pessoa no CRM vale para os outros perfis da empresa interna, nunca para os de clientes', async () => {
  const c = await cenario(() => ({ message_id: 'm1' }));
  const id = await c.pedir('direct', 'thiagosilvaaut', { conversa_id: await c.conversa(c.contas[1]), texto: 'Oi', quem: 'equipe' });
  assert.equal(await executarPedido(c.env, id, { esperar }), 'feito'); assert.equal(c.chamadas[0].caminho, '/101/messages');
  assert.equal(await executarPedido(c.env, await c.pedir('direct', 'manitinhaa', { conversa_id: 1, texto: 'Oi', quem: 'equipe' }), { esperar }), 'erro');
  assert.equal(await executarPedido(c.env, await c.pedir('publicar', 'thiagosilvaaut', { url: DO_ALBUM, quem: 'equipe' }), { esperar }), 'erro');
  assert.equal(c.chamadas.length, 1);
});

test('direct sem resposta da Meta fica incerto', async () => {
  const c = await cenario(() => { throw new Error('rede'); });
  const id = await c.pedir('direct', 'maninhocriativos', { conversa_id: await c.conversa(c.contas[0]), texto: 'Oi' });
  assert.equal(await executarPedido(c.env, id, { esperar }), 'incerto');
});

test('fotos: lista com legenda, capa do vídeo e imagens do álbum', async () => {
  const c = await cenario(() => ({ data: [
    { id: '1', media_type: 'IMAGE', media_url: 'https://a/1.jpg', caption: 'Oi', like_count: 3 }, { id: '2', media_type: 'VIDEO', media_url: 'https://a/2.mp4', thumbnail_url: 'https://a/2.jpg' },
    { id: '3', media_type: 'CAROUSEL_ALBUM', media_url: 'https://a/3.jpg', children: { data: [{ media_type: 'IMAGE', media_url: 'https://a/3a.jpg' }, { media_type: 'IMAGE', media_url: 'https://a/3b.jpg' }] } }], paging: { next: 'x', cursors: { after: 'CUR' } } }));
  const id = await c.pedir('fotos', 'maninhocriativos', { quantas: 6 });
  await executarPedido(c.env, id, { esperar });
  const r = JSON.parse((await c.ver(id)).resultado);
  assert.equal(c.chamadas[0].caminho, '/100/media'); assert.equal(c.chamadas[0].params.limit, '6'); assert.equal(r.proxima, 'CUR');
  assert.deepEqual(r.publicacoes.map(p => [p.tipo, p.imagens]), [['foto', ['https://a/1.jpg']], ['video', ['https://a/2.jpg']], ['album', ['https://a/3a.jpg', 'https://a/3b.jpg']]]);
});

const publicacao = (x = {}) => c => {
  if (c.caminho === '/100/media') return x.preparar || { id: 'P1' };
  if (c.caminho === '/P1') return { status_code: x.situacao || 'FINISHED' };
  if (c.caminho === '/100/media_publish') { if (x.cai) throw new Error('rede'); return { id: 'F9' }; }
  return { permalink: 'https://www.instagram.com/p/abc/' };
};
const DO_ALBUM = 'https://crm.maninhocriativos.com.br/manitinha/show-1.jpg';

test('publicar: prepara, espera ficar pronta e só então põe no ar, uma vez', async () => {
  const c = await cenario(publicacao());
  const id = await c.pedir('publicar', 'maninhocriativos', { url: DO_ALBUM, legenda: 'Hoje tem' });
  await executarPedido(c.env, id, { esperar }); await executarPedido(c.env, id, { esperar });
  assert.deepEqual(c.chamadas.map(x => x.caminho), ['/100/media', '/P1', '/100/media_publish', '/F9']);
  assert.deepEqual(c.chamadas[0].corpo, { image_url: DO_ALBUM, caption: 'Hoje tem' });
  assert.equal(JSON.parse((await c.ver(id)).resultado).link, 'https://www.instagram.com/p/abc/');
});

test('publicar: foto do WhatsApp vai por endereço temporário do Hub; endereço ou pasta estranhos não passam', async () => {
  const c = await cenario(publicacao());
  await executarPedido(c.env, await c.pedir('publicar', 'maninhocriativos', { chave: 'hub-midia/instagram/x.jpg', legenda: '' }), { esperar });
  assert.match(c.chamadas[0].corpo.image_url, /^https:\/\/hub\.teste\/midia-publica\/.{20,}/);
  const antes = c.chamadas.length;
  for (const dados of [{ url: 'https://mau.exemplo/a.jpg' }, { url: `${DO_ALBUM}?x=1` }, { chave: 'portfolio/a.jpg' }, {}]) assert.equal(await executarPedido(c.env, await c.pedir('publicar', 'maninhocriativos', dados), { esperar }), 'erro');
  assert.equal(c.chamadas.length, antes);
});

test('publicar: sem permissão, foto recusada, demora e queda no último passo', async () => {
  for (const [x, fim, publicou] of [[{ preparar: { status: 400, corpo: { error: { code: 10, message: 'permission' } } } }, 'erro', false], [{ situacao: 'ERROR' }, 'erro', false], [{ situacao: 'IN_PROGRESS' }, 'erro', false], [{ cai: true }, 'incerto', true]]) {
    const c = await cenario(publicacao(x));
    assert.equal(await executarPedido(c.env, await c.pedir('publicar', 'maninhocriativos', { url: DO_ALBUM }), { esperar }), fim, JSON.stringify(x));
    assert.equal(c.chamadas.some(y => y.caminho.endsWith('media_publish')), publicou);
  }
});
