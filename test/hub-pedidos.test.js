// Pedidos da Manitinha ao Hub: responder o Direct, ver e publicar fotos. As respostas da Meta são simuladas.
import test from 'node:test';
import assert from 'node:assert/strict';

import { onRequestPost as rota } from '../hub/functions/api/interno/pedido.js';
import { executarPedido } from '../hub/functions/api/_pedidos.js';
import { ambienteDeTeste, configurarApp, criarAutorizacao, criarEmpresa } from './helpers/hub-ambiente.mjs';

const esperar = async () => {};
async function cenario(meta, dupla = false) {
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
  const a = await criarAutorizacao(env, { companyId: interna, portfolio: 'p', token: 'token-maninho', contas: [{ id: '100', username: 'maninhocriativos' }, { id: '101', username: 'thiagosilvaaut' }, ...(dupla ? [{ id: '102', username: 'manitinhaa' }] : [])] });
  await criarAutorizacao(env, { companyId: cliente, portfolio: 'q', token: 'token-cliente', contas: [{ id: '200', username: dupla ? 'perfil.do.cliente' : 'manitinhaa' }] });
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

test('direct com áudio ou foto: a Meta busca por endereço temporário, a foto leva o texto depois e o arquivo de passagem some', async () => {
  const c = await cenario(() => ({ message_id: `m${Math.random()}` }));
  const r2 = new Map([['hub-midia/instagram/a.wav', new TextEncoder().encode('RIFF0000WAVEfmt ').buffer], ['hub-midia/instagram/f.jpg', new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer]]);
  c.env.MIDIA = { get: async k => (r2.has(k) ? { arrayBuffer: async () => r2.get(k) } : null), put: async (k, v) => { r2.set(k, v); }, delete: async k => { r2.delete(k); } };
  const conversa_id = await c.conversa(c.contas[0]), fazer = async dados => { const id = await c.pedir('direct', 'maninhocriativos', { conversa_id, ...dados }); const s = await executarPedido(c.env, id, { esperar }); return [s, await c.ver(id)]; };
  assert.equal((await fazer({ texto: 'Feliz ano novo!', falar: true, chave: 'hub-midia/instagram/a.wav' }))[0], 'feito');
  assert.equal(c.chamadas.length, 1, 'o que foi falado não vai também por escrito');
  assert.equal(c.chamadas[0].corpo.message.attachment.type, 'audio'); assert.match(c.chamadas[0].corpo.message.attachment.payload.url, /\/midia-publica\//);
  assert.equal((await fazer({ texto: 'Olha essa', chave: 'hub-midia/instagram/f.jpg' }))[0], 'feito');
  assert.deepEqual(c.chamadas.slice(1).map(x => x.corpo.message.attachment?.type ?? x.corpo.message.text), ['image', 'Olha essa']);
  assert.ok(!r2.has('hub-midia/instagram/a.wav') && !r2.has('hub-midia/instagram/f.jpg'));
  for (const [dados, erro] of [[{ texto: 'x', falar: true }, /não ficou pronto/], [{ texto: '', chave: 'outra/pasta.jpg' }, /fora da pasta/], [{ texto: '', chave: 'hub-midia/instagram/sumiu.jpg' }, /não está mais guardado/]]) {
    const [s, p] = await fazer(dados); assert.equal(s, 'erro'); assert.match(p.erro, erro);
  }
  assert.equal(c.chamadas.length, 3);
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

const ha = (c, id, min) => c.env.DB.prepare("UPDATE hub_pedidos SET atualizado_em = datetime('now', ?) WHERE id = ?").bind(`-${min} minutes`, id).run();
const VIDEO = 'hub-midia/instagram/v.mp4';

test('story sai sem legenda e reel com ela; feed não aceita vídeo nem reel aceita foto', async () => {
  const c = await cenario(publicacao());
  await executarPedido(c.env, await c.pedir('publicar', 'maninhocriativos', { url: DO_ALBUM, legenda: 'x', formato: 'story' }), { esperar });
  assert.deepEqual(c.chamadas[0].corpo, { media_type: 'STORIES', image_url: DO_ALBUM });
  await executarPedido(c.env, await c.pedir('publicar', 'maninhocriativos', { chave: VIDEO, video: true, legenda: 'x', formato: 'reel' }), { esperar });
  const reel = c.chamadas.filter(x => x.caminho === '/100/media')[1].corpo;
  assert.equal(reel.media_type, 'REELS'); assert.equal(reel.caption, 'x'); assert.match(reel.video_url, /midia-publica/);
  const antes = c.chamadas.length;
  for (const dados of [{ chave: VIDEO, video: true }, { url: DO_ALBUM, formato: 'reel' }, { url: DO_ALBUM, formato: 'outro' }, { url: 'https://mau.exemplo/v.mp4', video: true, formato: 'reel' }]) assert.equal(await executarPedido(c.env, await c.pedir('publicar', 'maninhocriativos', dados), { esperar }), 'erro');
  assert.equal(c.chamadas.length, antes);
});

test('collab: convida o outro perfil dela, aceita pelo token dele e conta como ficou', async () => {
  const aceite = x => c => (c.caminho === '/102/collaboration_invites' ? x : publicacao()(c));
  const c = await cenario(aceite({ success: true }), true);
  const id = await c.pedir('publicar', 'maninhocriativos', { chave: VIDEO, video: true, legenda: 'x', formato: 'reel', collab: true });
  assert.equal(await executarPedido(c.env, id, { esperar }), 'feito'); await executarPedido(c.env, id, { esperar });
  assert.deepEqual(c.chamadas[0].corpo.collaborators, ['manitinhaa']);
  const convites = c.chamadas.filter(x => x.caminho === '/102/collaboration_invites');
  assert.equal(convites.length, 1); assert.deepEqual(convites[0].corpo, { media_id: 'F9', accept: true });
  const r = JSON.parse((await c.ver(id)).resultado); assert.equal(r.collab, 'aceito'); assert.equal(r.collab_com, 'manitinhaa'); assert.ok(r.link);
  // Aceite recusado: o post saiu, entao nunca vira erro nem repete a publicacao.
  const d = await cenario(aceite({ status: 400, corpo: { error: { message: 'x' } } }), true), id2 = await d.pedir('publicar', 'maninhocriativos', { url: DO_ALBUM, collab: true });
  assert.equal(await executarPedido(d.env, id2, { esperar }), 'feito'); assert.equal(JSON.parse((await d.ver(id2)).resultado).collab, 'pendente');
  assert.equal(d.chamadas.filter(x => x.caminho.endsWith('media_publish')).length, 1);
});

test('collab: story, ou o outro perfil fora da empresa interna, não publica nada', async () => {
  const c = await cenario(publicacao(), true), semOutro = await cenario(publicacao());
  assert.equal(await executarPedido(c.env, await c.pedir('publicar', 'maninhocriativos', { url: DO_ALBUM, formato: 'story', collab: true }), { esperar }), 'erro');
  const id = await semOutro.pedir('publicar', 'maninhocriativos', { url: DO_ALBUM, collab: true });
  assert.equal(await executarPedido(semOutro.env, id, { esperar }), 'erro'); assert.match((await semOutro.ver(id)).erro, /@manitinhaa não está conectado/);
  assert.equal(c.chamadas.length + semOutro.chamadas.length, 0);
});

test('vídeo em preparo: a segunda chamada continua de onde parou e publica uma vez', async () => {
  const x = { situacao: 'IN_PROGRESS' }, c = await cenario(publicacao(x));
  const id = await c.pedir('publicar', 'maninhocriativos', { chave: VIDEO, video: true, formato: 'reel' });
  assert.equal(await executarPedido(c.env, id, { esperar }), 'fazendo');
  assert.equal(await executarPedido(c.env, id, { esperar }), null, 'cedo demais');
  x.situacao = 'FINISHED'; await ha(c, id, 1);
  assert.equal(await executarPedido(c.env, id, { esperar }), 'feito'); assert.equal(await executarPedido(c.env, id, { esperar }), null);
  assert.equal(c.chamadas.filter(y => y.caminho === '/100/media').length, 1); assert.equal(c.chamadas.filter(y => y.caminho.endsWith('media_publish')).length, 1);
  assert.equal(JSON.parse((await c.ver(id)).resultado).demorou, true);
});

test('parou no último passo: fica incerto e não publica de novo; preparo eterno desiste', async () => {
  const x = { situacao: 'IN_PROGRESS' }, c = await cenario(publicacao(x));
  const pedir = () => c.pedir('publicar', 'maninhocriativos', { chave: VIDEO, video: true, formato: 'reel' });
  const a = await pedir(), b = await pedir();
  await executarPedido(c.env, a, { esperar }); await executarPedido(c.env, b, { esperar });
  await c.env.DB.prepare("UPDATE hub_pedidos SET resultado = '{\"preparada\":\"P1\",\"publicando\":true}' WHERE id = ?").bind(a).run();
  await ha(c, a, 1); assert.equal(await executarPedido(c.env, a, { esperar }), null);
  await ha(c, a, 5); assert.equal(await executarPedido(c.env, a, { esperar }), 'incerto');
  await c.env.DB.prepare("UPDATE hub_pedidos SET criado_em = datetime('now', '-30 minutes') WHERE id = ?").bind(b).run(); await ha(c, b, 1);
  assert.equal(await executarPedido(c.env, b, { esperar }), 'erro');
  assert.ok(!c.chamadas.some(y => y.caminho.endsWith('media_publish')));
});

test('parou no último passo mas saiu: acha o post no perfil, aceita o collab e não publica de novo', async () => {
  const agora = new Date(Date.now() + 60e3).toISOString().replace(/\.\d+Z$/, '+0000'), velho = '2026-01-01T00:00:00+0000';
  let media = [], stories = [], estado = 'PUBLISHED';
  const c = await cenario(x => (x.caminho.endsWith('/media') ? { data: media } : x.caminho.endsWith('/stories') ? { data: stories } : x.caminho.endsWith('collaboration_invites') ? { success: true }
    : x.params.fields === 'status_code' ? { status_code: estado } : x.params.fields === 'permalink' ? { permalink: 'https://www.instagram.com/reel/x/' } : x.params.fields === 'is_ai_generated' ? { is_ai_generated: true } : { data: [] }), true);
  const parado = async dados => {
    const id = await c.pedir('publicar', 'manitinhaa', { chave: VIDEO, video: true, ...dados });
    await c.env.DB.prepare("UPDATE hub_pedidos SET situacao = 'fazendo', resultado = '{\"preparada\":\"P1\",\"publicando\":true}' WHERE id = ?").bind(id).run(); await ha(c, id, 5);
    return [await executarPedido(c.env, id, { esperar }), JSON.parse((await c.ver(id)).resultado)];
  };
  const reel = { formato: 'reel', legenda: 'Feliz 2027!', collab: true };
  media = [{ id: 'V', caption: 'Feliz 2027!', timestamp: velho }, { id: 'O', caption: 'Outro', timestamp: agora }];
  assert.equal((await parado(reel))[0], 'incerto', 'post antigo com a mesma legenda não serve');
  media.unshift({ id: 'N', caption: 'Feliz 2027!', timestamp: agora });
  const [s, r] = await parado(reel);
  assert.deepEqual([s, r.publicacao_id, r.collab, r.rotulo_ia, r.demorou], ['feito', 'N', 'aceito', true, true]);
  stories = [{ id: 'S', timestamp: agora }];
  assert.deepEqual([(await parado({ formato: 'story' }))[1].publicacao_id], ['S']);
  estado = 'FINISHED'; assert.equal((await parado({ formato: 'story' }))[0], 'incerto');
  assert.ok(!c.chamadas.some(x => x.caminho.endsWith('media_publish')));
});

const COMENTARIOS = { data: [{ id: 'M1', caption: 'Logo nova', permalink: 'https://www.instagram.com/p/a/', comments: { data: [
  { id: 'C1', text: 'Lindo!', username: 'ana', from: { id: '9' }, timestamp: '2026-12-29T10:00:00+0000' },
  { id: 'C2', text: 'Quanto custa?', username: 'beto', timestamp: '2026-12-29T11:00:00+0000', replies: { data: [{ username: 'ManinhoCriativos' }] } },
  { id: 'C3', text: 'feio', username: 'spam', hidden: true, timestamp: '2026-12-29T11:00:00+0000' }] } }] };

test('comentários: guarda os visíveis, marca os já respondidos e apaga os que sumiram', async () => {
  let resposta = COMENTARIOS; const c = await cenario(() => resposta);
  const ler = async () => executarPedido(c.env, await c.pedir('fotos', 'maninhocriativos', { acao: 'comentarios' }), { esperar });
  assert.equal(await ler(), 'feito');
  const linhas = async () => (await c.env.DB.prepare('SELECT id, respondido, autor FROM hub_comentarios ORDER BY id').all()).results.map(r => ({ ...r }));
  assert.deepEqual(await linhas(), [{ id: 'C1', respondido: 0, autor: 'ana' }, { id: 'C2', respondido: 1, autor: 'beto' }]);
  resposta = { data: [{ id: 'M1', comments: { data: [COMENTARIOS.data[0].comments.data[1]] } }] }; await ler();
  assert.deepEqual((await linhas()).map(l => l.id), ['C2']);
});

test('responder comentário: uma vez, só do próprio perfil, e falta de permissão vem explicada', async () => {
  const c = await cenario(x => (x.metodo === 'POST' ? { id: 'R1' } : COMENTARIOS));
  await executarPedido(c.env, await c.pedir('fotos', 'maninhocriativos', { acao: 'comentarios' }), { esperar });
  const responder = async (comentario_id, perfil = 'maninhocriativos') => executarPedido(c.env, await c.pedir('publicar', perfil, { acao: 'responder_comentario', comentario_id, texto: 'Obrigada!' }), { esperar });
  assert.equal(await responder('C1'), 'feito'); assert.equal(await responder('C1'), 'erro'); assert.equal(await responder('C2'), 'erro'); assert.equal(await responder('ZZ'), 'erro'); assert.equal(await responder('C1', 'thiagosilvaaut'), 'erro');
  const posts = c.chamadas.filter(x => x.metodo === 'POST'); assert.equal(posts.length, 1); assert.equal(posts[0].caminho, '/C1/replies'); assert.deepEqual(posts[0].corpo, { message: 'Obrigada!' });
  const s = await cenario(() => ({ status: 400, corpo: { error: { code: 10, message: '(#10) Application does not have permission for this action' } } }));
  const id = await s.pedir('fotos', 'maninhocriativos', { acao: 'comentarios' }); await executarPedido(s.env, id, { esperar });
  assert.match((await s.ver(id)).erro, /instagram_manage_comments/);
});

test('marcação: comenta no post do dono pelo endereço certo, e ligar o aviso nunca deixa o Direct de fora', async () => {
  let campos = ['messages', 'mentions'];
  const c = await cenario(x => (/subscribed_apps/.test(x.caminho) ? (x.metodo === 'POST' ? { success: true } : { data: [{ subscribed_fields: campos }] }) : { id: 'R9' }), true);
  const conta = (await c.env.DB.prepare("SELECT id FROM hub_ig_accounts WHERE username = 'manitinhaa'").first()).id;
  for (const id of ['m_70001', 'm_70001_90001']) await c.env.DB.prepare("INSERT INTO hub_comentarios (id, ig_account_id, publicacao_id, autor, texto, comentado_em) VALUES (?, ?, '70001', 'tthisilva', 'x', datetime('now'))").bind(id, conta).run();
  for (const comentario_id of ['m_70001', 'm_70001', 'm_70001_90001']) await executarPedido(c.env, await c.pedir('publicar', 'manitinhaa', { acao: 'responder_comentario', comentario_id, texto: 'Oi!' }), { esperar });
  assert.deepEqual(c.chamadas.map(x => [x.metodo, x.caminho, x.corpo]), [['POST', '/102/mentions', { media_id: '70001', message: 'Oi!' }], ['POST', '/102/mentions', { media_id: '70001', comment_id: '90001', message: 'Oi!' }]]);
  c.chamadas.length = 0; const ligar = async perfil => { const id = await c.pedir('fotos', perfil, { acao: 'ligar_marcacoes' }); await executarPedido(c.env, id, { esperar }); return c.ver(id); };
  assert.deepEqual(JSON.parse((await ligar('manitinhaa')).resultado).campos, campos);
  campos = ['mentions']; await ligar('manitinhaa'); assert.deepEqual(c.chamadas.filter(x => x.metodo === 'POST').map(x => x.params.subscribed_fields), ['messages,mentions', 'messages,mentions', 'messages']);
  assert.equal((await ligar('maninhocriativos')).situacao, 'erro');
});

test('rótulo de IA: vai em reel com collab e em story, também no post agendado antes da regra; foto só se pedir', async () => {
  const meta = c => (c.params.fields === 'is_ai_generated' ? { is_ai_generated: true } : c.caminho === '/102/collaboration_invites' ? { success: true } : publicacao()(c));
  const criado = async (dados) => {
    const c = await cenario(meta, true), id = await c.pedir('publicar', 'maninhocriativos', dados);
    assert.equal(await executarPedido(c.env, id, { esperar }), 'feito');
    return [c.chamadas.find(x => x.caminho === '/100/media' && x.corpo).corpo, JSON.parse((await c.ver(id)).resultado)];
  };
  // Sem o campo `ia`: é assim que os posts já agendados estão guardados.
  const [reel, r] = await criado({ chave: VIDEO, video: true, legenda: 'x', formato: 'reel', collab: true });
  assert.equal(reel.is_ai_generated, true); assert.deepEqual(reel.collaborators, ['manitinhaa']); assert.equal(r.rotulo_ia, true);
  assert.equal((await criado({ chave: VIDEO, video: true, formato: 'story' }))[0].is_ai_generated, true);
  assert.ok(!('is_ai_generated' in (await criado({ chave: VIDEO, video: true, formato: 'reel', ia: false }))[0]));
  assert.ok(!('is_ai_generated' in (await criado({ url: DO_ALBUM }))[0]));
  assert.equal((await criado({ url: DO_ALBUM, ia: true }))[0].is_ai_generated, true);
});

test('ensaio: prepara com o rótulo e confere, sem publicar, sem convidar e sem apagar o arquivo', async () => {
  const c = await cenario(publicacao(), true), apagados = [];
  const apagar = c.env.MIDIA?.delete?.bind(c.env.MIDIA);
  if (apagar) c.env.MIDIA.delete = async k => { apagados.push(k); return apagar(k); };
  const id = await c.pedir('fotos', 'maninhocriativos', { acao: 'ensaiar', chave: VIDEO, video: true, formato: 'reel', collab: true });
  assert.equal(await executarPedido(c.env, id, { esperar }), 'feito');
  assert.equal(c.chamadas[0].corpo.is_ai_generated, true);
  assert.ok(!c.chamadas.some(x => /media_publish|collaboration_invites/.test(x.caminho)));
  assert.deepEqual(apagados, []);
  assert.equal(JSON.parse((await c.ver(id)).resultado).situacao, 'FINISHED');
});
