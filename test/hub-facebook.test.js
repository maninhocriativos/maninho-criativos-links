// Página do Facebook e Messenger. As respostas da Meta são simuladas; nada sai para a rede.
import test from 'node:test';
import assert from 'node:assert/strict';

import { onRequestPost as webhook } from '../hub/functions/api/webhooks/meta/facebook.js';
import { onRequestGet as caixa, onRequestPost as ligar } from '../hub/functions/api/facebook/conversas.js';
import { onRequestGet as mensagens, onRequestPost as responder } from '../hub/functions/api/facebook/conversas/[id]/mensagens.js';
import { onRequestPost as mandarMidia } from '../hub/functions/api/facebook/conversas/[id]/midia.js';
import { onRequestGet as midia } from '../hub/functions/api/facebook/midia/[id].js';
import { executarPedido } from '../hub/functions/api/_pedidos.js';
import { ambienteDeTeste, assinar, configurarApp, criarAutorizacao, criarSessao, pedido } from './helpers/hub-ambiente.mjs';

const DONO = 'dono@teste.com', SEGREDO = 'segredo-de-teste-abcdef', JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]).buffer;
async function cenario(meta = () => null) {
  const env = ambienteDeTeste({ extra: { ADMIN_EMAIL: DONO } }), chamadas = [], r2 = new Map();
  env.MIDIA = { get: async k => (r2.has(k) ? { arrayBuffer: async () => r2.get(k), body: r2.get(k), size: r2.get(k).byteLength } : null), put: async (k, v) => { r2.set(k, v); }, delete: async k => { r2.delete(k); } };
  env.FETCH = async (url, o = {}) => {
    const u = new URL(url), c = { host: u.host, metodo: o.method || 'GET', caminho: u.pathname.replace(/^\/v[\d.]+/, ''), params: Object.fromEntries(u.searchParams), corpo: typeof o.body === 'string' ? JSON.parse(o.body) : o.body ?? null, auth: o.headers?.Authorization || '', headers: o.headers };
    chamadas.push(c);
    const r = meta(c, chamadas);
    if (r instanceof Response) return r;
    if (r) return new Response(JSON.stringify(r.corpo ?? r), { status: r.status || 200 });
    if (c.caminho === '/me/accounts') return new Response(JSON.stringify({ data: [
      { id: '900', name: 'Maninho Criativos', link: 'https://www.facebook.com/m', access_token: 'tk-900', instagram_business_account: { username: 'maninhocriativos' } },
      { id: '901', name: 'Manitinha', access_token: 'tk-901', instagram_business_account: { username: 'ManitinhaA' } },
      { id: '999', name: 'Outra', access_token: 'tk-999', instagram_business_account: { username: 'outra' } }] }));
    return new Response(JSON.stringify({ success: true }));
  };
  await configurarApp(env);
  const interna = (await env.DB.prepare("SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'").first()).id;
  await criarAutorizacao(env, { companyId: interna, portfolio: 'usuario-do-sistema', token: 'chave-do-sistema' });
  await env.DB.prepare("UPDATE hub_authorizations SET app_slug = 'anuncios'").run();
  const sessao = await criarSessao(env, { email: DONO, papelPlataforma: 'plataforma', empresaAtiva: interna });
  const chamar = async (rota, metodo = 'GET', corpo, params = {}, s = sessao) => { const r = await rota({ request: pedido('/x', { metodo, corpo, sessao: s }), env, params }); return { status: r.status, dados: await r.json() }; };
  let n = 0;
  const fazer = async (tipo, perfil, dados) => {
    const id = `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`;
    await env.DB.prepare('INSERT INTO hub_pedidos (id, tipo, perfil, dados) VALUES (?, ?, ?, ?)').bind(id, tipo, `facebook/${perfil}`, JSON.stringify(dados)).run();
    const situacao = await executarPedido(env, id, { esperar: async () => {} }), p = await env.DB.prepare('SELECT * FROM hub_pedidos WHERE id = ?').bind(id).first();
    return { id, situacao, erro: p.erro, r: JSON.parse(p.resultado || 'null') };
  };
  const chegar = async (messaging, { assinatura, pagina = '900' } = {}) => {
    const corpo = JSON.stringify({ object: 'page', entry: [{ id: pagina, messaging }] });
    return webhook({ request: new Request('https://hub.teste/w', { method: 'POST', body: corpo, headers: { 'X-Hub-Signature-256': assinatura ?? await assinar(SEGREDO, corpo) } }), env });
  };
  return { env, chamadas, r2, chamar, fazer, chegar, interna, sessao };
}
const msg = (message, { de = 'p1', para = '900', quando = Date.now() } = {}) => ({ sender: { id: de }, recipient: { id: para }, timestamp: quando, message });

test('ligar: só as duas Páginas, com o token de cada uma, e o motivo aparece quando a Meta recusa', async () => {
  let recusar = false;
  const c = await cenario(x => (recusar && x.caminho === '/901/subscribed_apps' ? { status: 400, corpo: { error: { message: 'sem pages_messaging' } } } : null));
  let r = await c.chamar(ligar, 'POST', {});
  assert.deepEqual(r.dados.paginas.map(p => [p.perfil, p.recebendo]), [['maninhocriativos', true], ['manitinhaa', true]]);
  const app = c.chamadas.find(x => x.caminho === '/1234567890/subscriptions');
  assert.equal(app.corpo.object, 'page'); assert.equal(app.corpo.callback_url, 'https://hub.teste/api/webhooks/meta/facebook');
  assert.deepEqual(c.chamadas.filter(x => /subscribed_apps/.test(x.caminho)).map(x => [x.caminho, x.auth]), [['/900/subscribed_apps', 'Bearer tk-900'], ['/901/subscribed_apps', 'Bearer tk-901']]);
  recusar = true;
  r = await c.chamar(ligar, 'POST', {});
  assert.match(r.dados.paginas[1].erro, /pages_messaging/); assert.equal(r.dados.paginas[0].recebendo, true);
  const banco = JSON.stringify((await c.env.DB.prepare('SELECT * FROM hub_fb_paginas').all()).results) + JSON.stringify((await c.env.DB.prepare('SELECT * FROM hub_audit').all()).results) + JSON.stringify(r.dados);
  assert.doesNotMatch(banco, /tk-9|chave-do-sistema/, 'token nunca sai nem é guardado');
});

test('webhook: assinatura primeiro, repetido não dobra, foto é baixada e o nome é buscado', async () => {
  const c = await cenario(x => (x.host === 'cdn.fb' ? new Response(JPG, { headers: { 'content-type': 'image/jpeg' } }) : x.caminho === '/p1' ? { first_name: 'Ana', last_name: 'Lima' } : null));
  await c.chamar(ligar, 'POST', {});
  assert.equal((await c.chegar([msg({ mid: 'a', text: 'x' })], { assinatura: 'sha256=00' })).status, 401);
  const lote = [msg({ mid: 'm1', text: 'Oi, tudo bem?' }), msg({ mid: 'm2', text: 'olha', attachments: [{ type: 'image', payload: { url: 'https://cdn.fb/1.jpg' } }, { type: 'image', payload: { url: 'https://cdn.fb/2.jpg' } }] }), msg({ mid: 'z', text: 'de fora' }, { para: '555' }), { sender: { id: 'p1' }, recipient: { id: '900' }, read: { watermark: 1 } }];
  for (let i = 0; i < 2; i++) assert.equal((await c.chegar(lote)).status, 200);
  const { dados } = await c.chamar(caixa);
  assert.equal(dados.conversas.length, 1);
  const [conversa] = dados.conversas;
  assert.equal(conversa.participante, 'Ana Lima'); assert.equal(conversa.nao_lidas, 3); assert.equal(conversa.conta.nome, 'Maninho Criativos'); assert.equal(conversa.pode_responder, true);
  const lidas = (await c.chamar(mensagens, 'GET', undefined, { id: conversa.id })).dados.mensagens;
  assert.deepEqual(lidas.map(m => [m.texto, m.midia_tipo, m.midia_status, m.tipo]), [['Oi, tudo bem?', '', '', 'texto'], ['olha', 'imagem', 'guardada', 'imagem'], ['', 'imagem', 'guardada', 'imagem']]);
  assert.equal((await c.chamar(caixa)).dados.conversas[0].nao_lidas, 0);
  const arquivo = await midia({ request: pedido('/x', { sessao: c.sessao }), env: c.env, params: { id: String(lidas[1].id) } });
  assert.equal(arquivo.status, 200); assert.equal(arquivo.headers.get('Content-Type'), 'image/jpeg');
  assert.equal((await midia({ request: pedido('/x'), env: c.env, params: { id: String(lidas[1].id) } })).status, 401);
});

test('responder: sai uma vez pela Página que recebeu, o eco não duplica e fora de 24 horas não sai', async () => {
  let n = 0;
  const c = await cenario(x => (/\/messages$/.test(x.caminho) ? { message_id: `out${++n}` } : null));
  await c.chamar(ligar, 'POST', {});
  await c.chegar([msg({ mid: 'm1', text: 'Oi' }, { para: '901' })]);
  const id = (await c.chamar(caixa)).dados.conversas[0].id, envios = () => c.chamadas.filter(x => /\/messages$/.test(x.caminho));
  assert.equal((await c.chamar(responder, 'POST', { texto: 'Olá!' }, { id })).status, 200);
  assert.deepEqual([envios()[0].caminho, envios()[0].auth, envios()[0].corpo], ['/901/messages', 'Bearer tk-901', { recipient: { id: 'p1' }, messaging_type: 'RESPONSE', message: { text: 'Olá!' } }]);
  await c.chegar([{ ...msg({ mid: 'out1', text: 'Olá!', is_echo: true }), sender: { id: '901' }, recipient: { id: 'p1' } }]);
  assert.equal((await c.chamar(mensagens, 'GET', undefined, { id })).dados.mensagens.length, 2);
  // Pelo conector: Página errada não envia; foto leva o texto depois.
  assert.match((await c.fazer('direct', 'maninhocriativos', { conversa_id: id, texto: 'x' })).erro, /não encontrada/);
  c.r2.set('hub-midia/instagram/f.jpg', JPG);
  assert.equal((await c.fazer('direct', 'manitinhaa', { conversa_id: id, texto: 'Olha', chave: 'hub-midia/instagram/f.jpg' })).situacao, 'feito');
  assert.deepEqual(envios().slice(1).map(x => x.corpo.message.attachment?.type ?? x.corpo.message.text), ['image', 'Olha']);
  assert.match((await c.fazer('direct', 'manitinhaa', { conversa_id: id, texto: 'x', falar: true })).erro, /não ficou pronto/);
  // Pela tela, com arquivo.
  const envio = new Request('https://hub.teste/x', { method: 'POST', body: JPG, headers: { ...Object.fromEntries(pedido('/x', { metodo: 'POST', corpo: {}, sessao: c.sessao }).headers), 'content-type': 'image/jpeg', 'content-length': '6' } });
  assert.equal((await mandarMidia({ request: envio, env: c.env, params: { id: String(id) } })).status, 200);
  await c.env.DB.prepare("UPDATE hub_fb_conversas SET ultima_entrada_em = datetime('now', '-25 hours')").run();
  const antes = envios().length;
  assert.equal((await c.chamar(responder, 'POST', { texto: 'tarde' }, { id })).status, 409);
  assert.equal(envios().length, antes);
  assert.equal((await c.chamar(responder, 'POST', { texto: 'x' }, { id: 77 })).status, 404);
});

test('publicar: cada formato no caminho certo, e capa e perfil não passam pelo feed', async () => {
  const c = await cenario(x => (x.host === 'rupload.facebook.com' ? { success: true } : x.corpo?.upload_phase === 'start' ? { video_id: 'v1' } : x.corpo?.upload_phase === 'finish' ? { success: true, post_id: 'pp' } : x.params.fields === 'status' ? { corpo: { status: { video_status: 'ready' } } }
    : /\/photos$/.test(x.caminho) ? { id: 'f1', post_id: '900_1' } : /\/(feed|videos|photo_stories)$/.test(x.caminho) ? { id: '900_2', post_id: '900_3' } : x.params.fields === 'permalink_url' ? { permalink_url: '/900/posts/1' } : null));
  const feitas = () => c.chamadas.filter(x => x.metodo === 'POST').map(x => x.caminho), limpar = () => { c.chamadas.length = 0; };
  const foto = 'https://crm.maninhocriativos.com.br/manitinha/praia-1.jpg';
  const casos = [
    [{ formato: 'feed', legenda: 'Só texto' }, ['/900/feed']], [{ formato: 'feed', legenda: 'Oi', url: foto }, ['/900/photos']], [{ formato: 'story', url: foto }, ['/900/photos', '/900/photo_stories']],
    [{ formato: 'capa', url: foto }, ['/900/photos', '/900']], [{ formato: 'perfil', url: foto }, ['/900/picture']],
    [{ formato: 'feed', video: true, chave: 'hub-midia/instagram/v.mp4', legenda: 'v' }, ['/900/videos']],
    [{ formato: 'reel', video: true, chave: 'hub-midia/instagram/v.mp4', legenda: 'v' }, ['/900/video_reels', '/video-upload/v27.0/v1', '/900/video_reels']],
    [{ formato: 'story', video: true, chave: 'hub-midia/instagram/v.mp4' }, ['/900/video_stories', '/video-upload/v27.0/v1', '/900/video_stories']],
  ];
  for (const [dados, caminhos] of casos) {
    limpar(); c.r2.set('hub-midia/instagram/v.mp4', JPG);
    const f = await c.fazer('publicar', 'maninhocriativos', dados);
    assert.equal(f.situacao, 'feito', f.erro);
    assert.deepEqual(feitas().map(x => x.replace(/v\d+\.\d+/, 'v27.0')), caminhos, JSON.stringify(dados));
    if (dados.formato === 'capa') assert.equal(c.chamadas.find(x => x.caminho === '/900/photos').corpo.published, false);
    if (dados.formato === 'reel') { const fim = c.chamadas.find(x => x.corpo?.upload_phase === 'finish'); assert.equal(fim.corpo.is_ai_generated, true); assert.equal(fim.corpo.description, 'v'); }
  }
  for (const [perfil, dados] of [['maninhocriativos', { formato: 'reel', url: foto }], ['maninhocriativos', { formato: 'capa' }], ['maninhocriativos', { formato: 'feed' }], ['maninhocriativos', { url: 'https://mal.com/a.jpg' }], ['maninhocriativos', { chave: 'outra/a.jpg' }], ['outra', { legenda: 'x' }]]) {
    limpar(); assert.equal((await c.fazer('publicar', perfil, dados)).situacao, 'erro', JSON.stringify(dados)); assert.deepEqual(feitas(), []);
  }
});

test('publicar nunca sai duas vezes: sem resposta fica incerto, e vídeo aceito só é acompanhado', async () => {
  let cair = true, pronto = false;
  const c = await cenario(x => {
    if (x.caminho === '/900/feed' && cair) throw new Error('rede');
    return x.host === 'rupload.facebook.com' ? { success: true } : x.corpo?.upload_phase === 'start' ? { video_id: 'v1' } : x.params.fields === 'status' ? { corpo: { status: { video_status: pronto ? 'ready' : 'processing' } } } : null;
  });
  const f = await c.fazer('publicar', 'maninhocriativos', { legenda: 'oi' });
  assert.equal(f.situacao, 'incerto');
  assert.equal(await executarPedido(c.env, f.id, { esperar: async () => {} }), null);
  c.r2.set('hub-midia/instagram/v.mp4', JPG);
  const v = await c.fazer('publicar', 'maninhocriativos', { formato: 'reel', video: true, chave: 'hub-midia/instagram/v.mp4' });
  assert.equal(v.situacao, 'fazendo'); assert.equal(v.r.enviada, true);
  pronto = true;
  await c.env.DB.prepare("UPDATE hub_pedidos SET atualizado_em = datetime('now', '-1 minutes') WHERE id = ?").bind(v.id).run();
  assert.equal(await executarPedido(c.env, v.id, { esperar: async () => {} }), 'feito');
  assert.equal(c.chamadas.filter(x => x.corpo?.upload_phase === 'finish').length, 1);
});

test('ver a Página e responder comentário', async () => {
  const c = await cenario(x => (x.caminho === '/900/posts' ? { data: [{ id: '900_1', message: 'Post', reactions: { summary: { total_count: 4 } }, comments: { summary: { total_count: 1 }, data: [{ id: '900_1_7', message: 'Lindo', from: { id: '5', name: 'Bia' } }] } }] } : x.params.fields?.startsWith('followers') ? { followers_count: 10 } : /comments$/.test(x.caminho) ? { id: 'c9' } : null));
  const v = await c.fazer('fotos', 'maninhocriativos', {});
  assert.equal(v.r.seguidores, 10); assert.equal(v.r.publicacoes[0].comentarios[0].comentario_id, '900_1_7');
  assert.equal((await c.fazer('publicar', 'maninhocriativos', { acao: 'responder_comentario', comentario_id: '900_1_7', texto: 'Obrigada!' })).r.resposta_id, 'c9');
  assert.equal((await c.fazer('publicar', 'maninhocriativos', { acao: 'responder_comentario', comentario_id: '../me', texto: 'x' })).situacao, 'erro');
});

test('ensaiar: a foto nasce escondida, é apagada, e nada é publicado', async () => {
  const c = await cenario(x => (x.caminho === '/debug_token' ? { data: { scopes: ['pages_manage_posts'] } } : x.caminho === '/900/photos' ? { id: '77' } : null));
  const r = await c.fazer('fotos', 'maninhocriativos', { acao: 'ensaiar', url: 'https://crm.maninhocriativos.com.br/manitinha/selfie.jpg' });
  assert.deepEqual([r.situacao, r.r.permissoes, r.r.foto_apagada], ['feito', ['pages_manage_posts'], true]);
  assert.deepEqual(c.chamadas.filter(x => x.metodo !== 'GET').map(x => [x.metodo, x.caminho, x.corpo?.published]), [['POST', '/900/photos', false], ['DELETE', '/77', undefined]]);
});

test('sem chave a tela diz o que falta, e quem não é o dono não entra', async () => {
  const c = await cenario();
  await c.env.DB.prepare("UPDATE hub_authorizations SET status = 'revogado'").run();
  const r = await c.chamar(ligar, 'POST', {});
  assert.equal(r.status, 409); assert.match(r.dados.error, /Trocar a chave/);
  const outro = await criarSessao(c.env, { email: 'x@teste.com', papelPlataforma: 'plataforma', empresaAtiva: c.interna });
  assert.equal((await c.chamar(caixa, 'GET', undefined, {}, outro)).status, 403);
});

test('comentários da Página: guarda só os dos outros, uma vez, some o apagado, e não responde duas vezes', async () => {
  const c1 = (id, extra = {}) => ({ id, message: 'Lindo', from: { id: '5', name: 'Bia' }, created_time: '2026-12-31T12:00:00+0000', ...extra });
  let lista = [c1('900_1_1'), c1('900_1_2', { from: undefined }), c1('900_1_3', { from: { id: '901', name: 'Manitinha' } }), c1('900_1_4', { comments: { data: [{ from: { id: '900' } }] } }), c1('900_1_5', { is_hidden: true })];
  const c = await cenario(x => (x.caminho === '/900/posts' ? { data: [{ id: '900_1', message: 'Post', permalink_url: 'https://www.facebook.com/p', comments: { data: lista } }] } : x.metodo !== 'GET' && /comments$/.test(x.caminho) ? { id: 'c9' } : null));
  await c.chamar(ligar, 'POST', {});
  // As datas do teste sao fixas: a limpeza de 60 dias nao pode levar o que ele confere.
  const perto = new Date(Date.now() - 3600e3).toISOString(); lista = lista.map(x => ({ ...x, created_time: perto }));
  const ver = async () => (await c.env.DB.prepare('SELECT id, autor, respondido FROM hub_fb_comentarios ORDER BY id').all()).results.map(x => [x.id, x.autor, x.respondido]);
  assert.equal((await c.fazer('fotos', 'maninhocriativos', { acao: 'comentarios' })).situacao, 'feito');
  assert.deepEqual(await ver(), [['900_1_1', 'Bia', 0], ['900_1_2', '', 0], ['900_1_4', 'Bia', 1]]);
  const responder = extra => c.fazer('publicar', 'maninhocriativos', { acao: 'responder_comentario', comentario_id: '900_1_1', texto: 'Obrigada!', ...extra });
  assert.equal((await responder()).r.resposta_id, 'c9'); assert.match((await responder()).erro, /já foi respondido/); assert.equal((await responder({ de_novo: true })).situacao, 'feito');
  lista = lista.filter(x => x.id !== '900_1_2'); await c.fazer('fotos', 'maninhocriativos', { acao: 'comentarios' });
  assert.deepEqual(await ver(), [['900_1_1', 'Bia', 1], ['900_1_4', 'Bia', 1]]);
});

test('vídeo: vai o arquivo, nunca um endereço para o Facebook buscar; o ensaio não conclui nem deixa nada', async () => {
  const c = await cenario(x => (x.host === 'rupload.facebook.com' ? { success: true } : x.corpo?.upload_phase === 'start' ? { video_id: 'v1' } : x.corpo?.upload_phase === 'finish' ? { success: true, post_id: 'pp' } : x.params.fields === 'status' ? { status: { video_status: 'ready' } } : /\/videos$/.test(x.caminho) ? { id: 'v2' } : null));
  const v = { video: true, chave: 'hub-midia/instagram/v.mp4' }, por = () => c.r2.set(v.chave, JPG);
  por(); await c.fazer('publicar', 'maninhocriativos', { ...v, formato: 'reel', legenda: 'v' });
  const envio = c.chamadas.find(x => x.host === 'rupload.facebook.com');
  assert.equal(envio.corpo.byteLength, 6); assert.equal(envio.headers.file_size, '6'); assert.equal(envio.headers.offset, '0'); assert.equal(envio.headers.file_url, undefined);
  por(); await c.fazer('publicar', 'maninhocriativos', { ...v, formato: 'feed', legenda: 'Oi' });
  const feed = c.chamadas.find(x => /\/videos$/.test(x.caminho)); assert.equal(feed.auth, 'Bearer tk-900'); assert.equal(feed.corpo.get('description'), 'Oi'); assert.equal(feed.corpo.get('source').size, 6); assert.equal(feed.corpo.get('file_url'), null);
  c.r2.clear(); assert.match((await c.fazer('publicar', 'maninhocriativos', { ...v, formato: 'reel' })).erro, /não está mais guardado/);
  por(); c.chamadas.length = 0; const e = await c.fazer('fotos', 'maninhocriativos', { acao: 'ensaiar', ...v });
  assert.equal(e.situacao, 'feito', e.erro); assert.deepEqual(e.r.apagados, [true, true]); assert.ok(!c.chamadas.some(x => x.corpo?.upload_phase === 'finish')); assert.equal(c.chamadas.find(x => /\/videos$/.test(x.caminho)).corpo.get('published'), 'false');
});

test('dados da Página: grava só o pedido, confere lendo de novo, e recusa se mudou depois da prévia', async () => {
  let pagina = { about: 'Antiga', description: 'Texto', emails: ['a@teste.com'] }, aceitar = true;
  const c = await cenario(x => { if (x.caminho !== '/900') return null; if (x.metodo === 'POST') { if (aceitar) pagina = { ...pagina, ...x.corpo }; return { success: true }; } return { ...pagina }; });
  assert.deepEqual((await c.fazer('fotos', 'maninhocriativos', { acao: 'dados' })).r.dados, { bio: 'Antiga', descricao: 'Texto', telefone: '', site: '', email: 'a@teste.com' });
  const editar = (mudar, antes, perfil = 'maninhocriativos') => c.fazer('publicar', perfil, { acao: 'editar_pagina', mudar, antes });
  const r = await editar({ bio: 'Nova', email: 'b@teste.com' }, { bio: 'Antiga', email: 'a@teste.com' });
  assert.equal(r.situacao, 'feito', r.erro); assert.deepEqual(r.r.depois, { bio: 'Nova', email: 'b@teste.com' });
  const envio = c.chamadas.find(x => x.metodo === 'POST'); assert.deepEqual(envio.corpo, { about: 'Nova', emails: ['b@teste.com'] }); assert.equal(envio.auth, 'Bearer tk-900');
  c.chamadas.length = 0;
  assert.match((await editar({ bio: 'Outra' }, { bio: 'Antiga' })).erro, /mudou depois da prévia/);
  for (const m of [{}, { name: 'x' }, { bio: '' }, { bio: 'x'.repeat(101) }, { bio: 5 }]) assert.equal((await editar(m, { bio: 'Nova' })).situacao, 'erro', JSON.stringify(m));
  assert.equal((await editar({ bio: 'x' }, { bio: 'Nova' }, 'outra')).situacao, 'erro'); assert.ok(!c.chamadas.some(x => x.metodo === 'POST'));
  aceitar = false; assert.match((await editar({ bio: 'Outra' }, { bio: 'Nova' })).erro, /continua como estava/);
});

test('várias fotos: sobem escondidas na ordem, um post só; se uma falha nada vai ao ar, e os arquivos saem', async () => {
  let n = 0, falhar = false;
  const c = await cenario(x => (/\/photos$/.test(x.caminho) ? (++n === 2 && falhar ? { status: 400, corpo: { error: { message: 'foto ruim' } } } : { id: `f${n}` }) : /\/feed$/.test(x.caminho) ? { id: '900_9' } : null));
  const fotos = ['a', 'b', 'c'].map(k => ({ chave: `hub-midia/instagram/${k}.jpg` })), por = () => fotos.forEach(f => c.r2.set(f.chave, JPG));
  por(); const r = await c.fazer('publicar', 'maninhocriativos', { formato: 'feed', legenda: 'Três', fotos });
  assert.equal(r.situacao, 'feito', r.erro); assert.equal(c.r2.size, 0);
  assert.ok(c.chamadas.filter(x => /photos$/.test(x.caminho)).every(x => x.corpo.published === false));
  assert.deepEqual(c.chamadas.find(x => /feed$/.test(x.caminho)).corpo, { message: 'Três', attached_media: [{ media_fbid: 'f1' }, { media_fbid: 'f2' }, { media_fbid: 'f3' }] });
  n = 0; falhar = true; c.chamadas.length = 0; por();
  assert.equal((await c.fazer('publicar', 'maninhocriativos', { formato: 'feed', fotos })).situacao, 'erro'); assert.ok(!c.chamadas.some(x => /feed$/.test(x.caminho)));
  for (const d of [{ formato: 'story', fotos }, { formato: 'feed', fotos: [fotos[0]] }, { formato: 'feed', fotos: Array(11).fill(fotos[0]) }, { formato: 'feed', fotos: [{ chave: 'outra/a.jpg' }, fotos[0]] }]) assert.equal((await c.fazer('publicar', 'maninhocriativos', d)).situacao, 'erro');
});

test('chamar quem comentou: uma mensagem privada pelo comentário, a conversa fica guardada, e quem não pode não é chamado', async () => {
  let pode = true, cair = false;
  const c = await cenario(x => (x.caminho === '/900_1_7' ? { can_reply_privately: pode, from: { id: '5', name: 'Bia' } } : x.caminho === '/900/messages' ? (cair ? (() => { throw new Error('rede'); })() : { recipient_id: 'psid', message_id: 'm9' }) : null));
  await c.chamar(ligar, 'POST', {});
  const chamar = d => c.fazer('publicar', 'maninhocriativos', { acao: 'mensagem_privada', comentario_id: '900_1_7', texto: 'Oi, Bia!', ...d }), envios = () => c.chamadas.filter(x => x.caminho === '/900/messages');
  assert.equal((await chamar()).situacao, 'feito'); assert.deepEqual(envios()[0].corpo, { recipient: { comment_id: '900_1_7' }, message: { text: 'Oi, Bia!' } });
  const [conversa] = (await c.chamar(caixa)).dados.conversas; assert.equal(conversa.participante, 'Bia'); assert.equal(conversa.pode_responder, false, 'só depois que ela responder');
  await c.chegar([{ ...msg({ mid: 'outro', text: 'Oi, Bia!', is_echo: true }), sender: { id: '900' }, recipient: { id: 'psid' } }]);
  assert.equal((await c.chamar(mensagens, 'GET', undefined, { id: conversa.id })).dados.mensagens.length, 1, 'a cópia da Meta não dobra');
  pode = false; assert.match((await chamar()).erro, /não deixa chamar/); assert.equal(envios().length, 1);
  pode = true; cair = true; assert.equal((await chamar()).situacao, 'incerto');
  for (const d of [{ texto: '' }, { comentario_id: '../me' }]) assert.equal((await chamar(d)).situacao, 'erro');
});

test('corrigir e apagar post: só o desta Página, com o texto conferido; comentário oculto sai da fila', async () => {
  let texto = 'Antigo', aceitar = true;
  const c = await cenario(x => { if (x.caminho === '/900_1' && x.metodo === 'POST') { if (aceitar) texto = x.corpo.message; return { success: true }; } return x.caminho === '/900_1' && x.metodo === 'GET' ? { message: texto, permalink_url: 'https://www.facebook.com/p' } : null; });
  await c.chamar(ligar, 'POST', {});
  const f = (acao, d) => c.fazer('publicar', 'maninhocriativos', { acao, ...d });
  assert.equal((await f('editar_post', { post_id: '900_1', texto: 'Novo', antes: 'Antigo' })).situacao, 'feito'); assert.equal(texto, 'Novo');
  assert.match((await f('editar_post', { post_id: '900_1', texto: 'X', antes: 'Antigo' })).erro, /mudou depois da prévia/);
  aceitar = false; assert.match((await f('editar_post', { post_id: '900_1', texto: 'X', antes: 'Novo' })).erro, /continua como estava/);
  c.chamadas.length = 0;
  for (const id of ['901_1', '900', '900_1/../x', '']) assert.equal((await f('apagar_post', { post_id: id })).situacao, 'erro', id);
  assert.ok(!c.chamadas.some(x => x.metodo !== 'GET'));
  assert.equal((await f('apagar_post', { post_id: '900_1' })).situacao, 'feito'); assert.deepEqual(c.chamadas.filter(x => x.metodo === 'DELETE').map(x => x.caminho), ['/900_1']);
  const guarda = id => c.env.DB.prepare("INSERT INTO hub_fb_comentarios (id, pagina_ref, publicacao_id, comentado_em) VALUES (?, 1, '900_2', datetime('now'))").bind(id).run();
  c.chamadas.length = 0; for (const id of ['900_2_1', '900_2_2', '900_2_3']) await guarda(id);
  for (const [fazer, id] of [['ocultar', '900_2_1'], ['apagar', '900_2_2'], ['curtir', '900_2_3'], ['mostrar', '900_2_3']]) assert.equal((await f('cuidar_comentario', { comentario_id: id, fazer })).situacao, 'feito', fazer);
  assert.equal((await f('cuidar_comentario', { comentario_id: '900_2_3', fazer: 'constructor' })).situacao, 'erro');
  assert.deepEqual(c.chamadas.filter(x => x.metodo !== 'GET').map(x => [x.metodo, x.caminho, x.corpo]), [['POST', '/900_2_1', { is_hidden: true }], ['DELETE', '/900_2_2', null], ['POST', '/900_2_3/likes', {}], ['POST', '/900_2_3', { is_hidden: false }]]);
  assert.deepEqual((await c.env.DB.prepare('SELECT id FROM hub_fb_comentarios').all()).results.map(x => x.id), ['900_2_3']);
});

test('relatório: o número do período, o de antes, e o que a Meta não informa não vira zero', async () => {
  const d = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 19) + '+0000';
  const c = await cenario(x => { if (!/insights$/.test(x.caminho)) return x.params.fields === 'followers_count' ? { followers_count: 12 } : null; assert.equal(x.params.period, 'week'); return x.params.metric === 'page_media_view' ? { data: [{ values: [{ value: 10, end_time: d(8) }, { value: 30, end_time: d(1) }] }] } : x.params.metric === 'page_views_total' ? { status: 400, corpo: { error: { message: 'invalid metric' } } } : { data: [] }; });
  const { r } = await c.fazer('fotos', 'maninhocriativos', { acao: 'relatorio', dias: 7 });
  assert.equal(r.seguidores, 12); assert.equal(r.numeros.visualizacoes.valor, 30); assert.equal(r.numeros.visualizacoes.antes, 10); assert.equal(r.numeros.interacoes, null); assert.match(r.recusas[0], /visitas_ao_perfil/);
});
