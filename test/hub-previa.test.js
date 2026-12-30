// Story, reel e publicação compartilhados abrem na conversa, ao vivo e sem cópia. Nenhum teste toca a rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as previa } from '../hub/functions/api/midia/previa/[id].js';
import { acharReel, normalizarEventos } from '../hub/functions/api/_meta.js';
import { publicacaoEm, reconhecer, transmitir } from '../hub/functions/api/_previa.js';
import { ambienteDeTeste, configurarApp, criarAutorizacao, criarEmpresa, criarSessao, pedido } from './helpers/hub-ambiente.mjs';

const CDN = 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1&signature=x';
const resp = (corpo, mime, status = 200, extra = {}) => new Response(corpo, { status, headers: { ...(mime ? { 'content-type': mime } : {}), ...extra } });
const rede = mapa => { const vistos = []; const f = async (url, init) => { vistos.push({ url, init }); const r = mapa[url]; if (!r) throw new Error('rede'); return r(); }; f.vistos = vistos; return f; };

test('reconhece foto, video e publicacao, e separa o que saiu do ar do que so falhou agora', async () => {
  const como = async r => (await reconhecer(CDN, { busca: rede({ [CDN]: r }) })).tipo;
  assert.equal(await como(() => resp('x', 'image/jpeg')), 'imagem');
  assert.equal(await como(() => resp('x', 'video/mp4')), 'video');
  assert.equal(await como(() => resp(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 105, 115, 111, 109]), 'application/octet-stream')), 'video');
  assert.equal(await como(() => resp(new Uint8Array([0xff, 0xd8, 0xff]), '')), 'imagem');
  assert.equal(await como(() => resp('', '', 404)), 'fora_do_ar');
  assert.equal(await como(() => resp('', '', 503)), 'falhou');
  assert.equal(await como(() => { throw new Error('rede'); }), 'falhou');
  assert.equal(await como(() => resp('<html>entre na sua conta</html>', 'text/html')), 'fora_do_ar');
  const p = await reconhecer(CDN, { busca: rede({ [CDN]: () => resp('<meta property="og:url" content="https://www.instagram.com/maninho/reel/ABC_12-x/">', 'text/html') }) });
  // A página não abriu: o cartão sai só com o endereço.
  assert.deepEqual(p, { tipo: 'publicacao', reel: true, abrir: 'https://www.instagram.com/reel/ABC_12-x/', imagem: '', video: '', autor: '', legenda: '', proporcao: 0, quadro: '' });
});

test('endereco da publicacao: direto, por desvio e escapado; story nao se incorpora', async () => {
  const semRede = rede({});
  assert.equal((await reconhecer('https://www.instagram.com/p/ABCDE1/?x=1', { busca: semRede })).tipo, 'publicacao'); assert.deepEqual(semRede.vistos.map(v => v.url), ['https://www.instagram.com/p/ABCDE1/']);
  assert.equal((await reconhecer(CDN, { busca: rede({ [CDN]: () => resp(null, '', 302, { location: 'https://www.instagram.com/p/ABCDE1/' }) }) })).tipo, 'publicacao');
  assert.equal(publicacaoEm('"https:\\/\\/www.instagram.com\\/p\\/ABCDE1\\/"').abrir, 'https://www.instagram.com/p/ABCDE1/');
  assert.equal(publicacaoEm('https://www.instagram.com/stories/ana/123456/'), null);
});

test('cartao da publicacao: capa, video, autor e legenda; endereco de fora da Meta nao entra', async () => {
  const url = 'https://www.instagram.com/reel/ABCDE1/', html = video => `<meta property="og:video" content="${video}" /><meta property="og:video:width" content="720"/><meta property="og:video:height" content="1280"/><meta property="og:title" content="Ana on Instagram: &quot;Olá &#x1f600; &amp; tchau&quot;"/><meta property="og:image" content="https://scontent.cdninstagram.com/a.jpg?a=1&amp;b=2"/><meta property="og:url" content="https://www.instagram.com/ana.s/reel/ABCDE1/"/>`;
  const f = rede({ [url]: () => resp(html('https://scontent.cdninstagram.com/v.mp4'), 'text/html') });
  assert.deepEqual(await reconhecer(url, { busca: f }), { tipo: 'publicacao', reel: true, abrir: url, imagem: 'https://scontent.cdninstagram.com/a.jpg?a=1&b=2', video: 'https://scontent.cdninstagram.com/v.mp4', autor: 'ana.s', legenda: 'Olá 😀 & tchau', proporcao: 720 / 1280, quadro: '' });
  // O player oficial só entra quando o Instagram deixa aquele vídeo tocar fora dele.
  const player = async corpo => (await reconhecer(url, { busca: rede({ [url]: () => resp('', 'text/html'), [`${url}embed/`]: () => resp(corpo, 'text/html') }) })).quadro;
  assert.equal(await player('<div class="EmbeddedMedia">'), `${url}embed/`);
  assert.equal(await player('<div class="EmbeddedMedia"><div class="WatchOnInstagram">'), ''); assert.equal(await player('<html>entre</html>'), '');
  assert.match(f.vistos[0].init.headers['User-Agent'], /ManinhoHub/);
  assert.equal((await reconhecer(url, { busca: rede({ [url]: () => resp(html('https://site.com/v.mp4'), 'text/html') }) })).video, '');
});

test('arquivo do reel pela consulta oficial: procura nas paginas, e so com nome e codigo validos', async () => {
  const env = ambienteDeTeste(), vistos = [];
  env.FETCH = async url => {
    const f = new URL(url).searchParams.get('fields'); vistos.push(f);
    const data = f.includes('.after(QUJD)') ? [{ permalink: 'https://www.instagram.com/reel/ABCDE1/', media_url: 'https://scontent.cdninstagram.com/v.mp4', thumbnail_url: 'https://scontent.cdninstagram.com/a.jpg' }] : [{ permalink: 'https://www.instagram.com/reel/OUTRO1/' }];
    return Response.json({ business_discovery: { media: { data, paging: { cursors: { after: 'QUJD' } } } } });
  };
  const achar = (autor, codigo) => acharReel(env, { igUserId: '1', token: 't', autor, codigo });
  assert.deepEqual(await achar('ana.s', 'ABCDE1'), { video: 'https://scontent.cdninstagram.com/v.mp4', imagem: 'https://scontent.cdninstagram.com/a.jpg' });
  assert.equal(vistos.length, 2); assert.match(vistos[0], /^business_discovery\.username\(ana\.s\)\{media\.limit\(50\)/);
  assert.equal(await achar('ana){id}', 'ABCDE1'), null); assert.equal(vistos.length, 2);
  assert.equal(await achar('ana', 'NAOTEM'), null); assert.equal(vistos.length, 5);
});

test('nunca sai da Meta, nem por desvio', async () => {
  for (const url of ['https://site.com/a.jpg', 'http://lookaside.fbsbx.com/a', 'https://fbsbx.com.site.com/a', 'https://127.0.0.1/a', 'https://instagram.com:8443/a']) {
    const f = rede({}); assert.equal((await reconhecer(url, { busca: f })).tipo, 'fora_do_ar', url); assert.equal(f.vistos.length, 0, url);
  }
  const f = rede({ [CDN]: () => resp(null, '', 302, { location: 'https://site.com/a.jpg' }) });
  assert.equal((await transmitir(CDN, { busca: f })).status, 404); assert.equal(f.vistos.length, 1);
});

test('passa o arquivo adiante com a parte pedida, sem cache, e pagina nunca passa', async () => {
  const f = rede({ [CDN]: () => resp('abc', 'video/mp4', 206, { 'content-range': 'bytes 0-2/9' }) });
  const r = await transmitir(CDN, { faixa: 'bytes=0-2', busca: f });
  assert.equal(r.status, 206); assert.equal(r.headers.get('content-range'), 'bytes 0-2/9'); assert.match(r.headers.get('cache-control'), /no-store/);
  assert.equal(f.vistos[0].init.headers.Range, 'bytes=0-2'); assert.equal(await r.text(), 'abc');
  assert.equal((await transmitir(CDN, { como: 'video', busca: rede({ [CDN]: () => resp('<html>', 'text/html') }) })).status, 404);
  assert.equal((await transmitir(CDN, { como: 'video', busca: rede({ [CDN]: () => resp('x', 'application/octet-stream') }) })).headers.get('content-type'), 'video/mp4');
});

test('resposta a um story guarda de qual story era', () => {
  const evento = (message, eco) => normalizarEventos({ object: 'instagram', entry: [{ id: '100', messaging: [{ sender: { id: eco ? '100' : 'c' }, recipient: { id: eco ? 'c' : '100' }, timestamp: Date.now(), message: { mid: 'm', ...message } }] }] })[0];
  const reply_to = { story: { url: CDN, id: '9' } };
  const e = evento({ text: 'Amei', reply_to });
  assert.deepEqual([e.tipo, e.texto, e.link, e.nome], ['texto', 'Amei', CDN, 'Respondeu ao seu story']);
  assert.equal(evento({ text: 'Oi', is_echo: true, reply_to }, true).nome, 'Resposta a um story');
  assert.equal(evento({ text: 'Oi', reply_to: { mid: 'outra' } }).link, '');
});

test('rota: so o dono ve, cliente recebe 404, e a pagina antiga ainda acha a publicacao', async () => {
  const env = ambienteDeTeste(); await configurarApp(env);
  const interna = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  const cliente = await criarEmpresa(env, 'Cliente', 'cliente-externo');
  const { contaIds } = await criarAutorizacao(env, { companyId: interna, portfolio: 'p', token: 't', contas: [{ id: '100', username: 'm' }] });
  const c = await env.DB.prepare(`INSERT INTO hub_conversations (ig_account_id, company_id, participante_id, ultima_mensagem_em) VALUES (?, ?, 'x', datetime('now')) RETURNING id`).bind(contaIds[0], interna).first();
  const nova = (mid, link, mime = '', chave = '') => env.DB.prepare(`INSERT INTO hub_messages (conversation_id, direcao, mid, tipo, texto, status, ocorrido_em, midia_link, midia_mime, midia_chave) VALUES (?, 'entrada', ?, 'texto', '', 'recebida', datetime('now'), ?, ?, ?) RETURNING id`).bind(c.id, mid, link, mime, chave).first();
  const { id } = await nova('a', CDN), { id: velha } = await nova('b', '', 'text/html', 'hub-midia/1/x.bin');
  env.FETCH = rede({ [CDN]: () => resp('foto', 'image/jpeg') });
  env.MIDIA = { get: async () => ({ body: '<a href="https://www.instagram.com/p/ABCDE1/">' }), put: () => assert.fail('nada pode ser guardado') };
  const abrir = async (n, sessao, busca = '') => previa({ request: pedido(`/api/midia/previa/${n}${busca}`, { sessao }), env, params: { id: String(n) } });
  const dono = await criarSessao(env, { email: 'dono@maninho.test', papelPlataforma: 'plataforma', empresaAtiva: interna });
  const fora = await criarSessao(env, { email: 'g@cliente.test', empresaAtiva: cliente });
  assert.equal((await abrir(id)).status, 401); assert.equal((await abrir(id, fora)).status, 404); assert.equal(env.FETCH.vistos.length, 0);
  assert.deepEqual(await (await abrir(id, dono)).json(), { tipo: 'imagem' });
  assert.equal(await (await abrir(id, dono, '?ver=imagem')).text(), 'foto');
  const capa = busca => `?arquivo=${encodeURIComponent(busca)}`, antes = env.FETCH.vistos.length;
  assert.equal((await abrir(id, dono, capa('https://site.com/a.jpg'))).status, 404); assert.equal((await abrir(id, fora, capa(CDN))).status, 404);
  assert.equal(env.FETCH.vistos.length, antes); assert.equal(await (await abrir(id, dono, capa(CDN))).text(), 'foto');
  assert.equal((await (await abrir(velha, dono)).json()).abrir, 'https://www.instagram.com/p/ABCDE1/');
});
