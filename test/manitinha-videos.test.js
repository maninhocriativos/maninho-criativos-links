// Importação de vídeo do Drive para o R2 e a rota que serve o arquivo.
// Nada toca a rede: o Drive e o bucket são de mentira.
import test from 'node:test';
import assert from 'node:assert/strict';

import { idDoDrive, onRequestPost, onRequestGet as listarVideos } from '../functions/api/admin/manitinha-videos.js';
import { onRequestGet as servir } from '../manitinha-links/functions/video/[arquivo].js';

/** Bucket de mentira com a parte do R2 que as rotas usam. */
function balde(inicial = {}) {
  const dados = new Map(Object.entries(inicial));
  return {
    dados,
    async put(chave, corpo, opcoes) {
      const bytes = corpo instanceof Uint8Array ? corpo : new Uint8Array(await new Response(corpo).arrayBuffer());
      dados.set(chave, { bytes, opcoes });
    },
    async head(chave) {
      const o = dados.get(chave);
      return o ? { size: o.bytes.length, httpEtag: '"abc"' } : null;
    },
    async get(chave, opcoes) {
      const o = dados.get(chave);
      if (!o) return null;
      const r = opcoes?.range;
      const bytes = r ? o.bytes.slice(r.offset, r.offset + r.length) : o.bytes;
      return { body: bytes, size: o.bytes.length, httpEtag: '"abc"' };
    },
    async list({ prefix }) {
      return { objects: [...dados.keys()].filter(k => k.startsWith(prefix)).map(k => ({ key: k, size: dados.get(k).bytes.length, uploaded: new Date(0) })) };
    },
    async delete(chave) { dados.delete(chave); },
  };
}

const LINK = 'https://drive.google.com/file/d/1A2b3C4d5E6f7G8h9I0jKlMnOpQr/view?usp=sharing';
const pedido = (corpo, metodo = 'POST') => new Request('https://exemplo/api/admin/manitinha-videos', {
  method: metodo, headers: { cookie: 'mc_admin_session=qualquer' }, body: corpo ? JSON.stringify(corpo) : undefined,
});
// requireAuth só precisa achar a sessão: basta o DB responder uma linha.
const comSessao = extra => ({
  DB: { prepare: () => ({ bind: () => ({ first: async () => ({ id: 1, user_id: null, status: 'active', role: null }) }) }) },
  ...extra,
});

function respostaFalsa(tipo, corpo = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])) {
  return new Response(corpo, { status: 200, headers: { 'content-type': tipo } });
}

test('o id sai de qualquer forma de link do Drive, e lixo vira null', () => {
  for (const link of [
    LINK,
    'https://drive.google.com/file/d/1A2b3C4d5E6f7G8h9I0jKlMnOpQr/preview',
    'https://drive.google.com/open?id=1A2b3C4d5E6f7G8h9I0jKlMnOpQr',
    'https://drive.google.com/uc?export=download&id=1A2b3C4d5E6f7G8h9I0jKlMnOpQr',
  ]) assert.equal(idDoDrive(link), '1A2b3C4d5E6f7G8h9I0jKlMnOpQr', link);
  for (const ruim of ['', null, 'colado errado', 'https://drive.google.com/file/d/curto/view']) {
    assert.equal(idDoDrive(ruim), null, String(ruim));
  }
});

test('importa o vídeo para o bucket, com nome limpo e prefixo', async t => {
  const STORAGE = balde();
  t.mock.method(globalThis, 'fetch', async () => respostaFalsa('video/mp4'));
  const r = await onRequestPost({ request: pedido({ nome: 'Sol de Verão!', link: LINK }), env: comSessao({ STORAGE }) });
  assert.equal(r.status, 201);
  const corpo = await r.json();
  assert.equal(corpo.arquivo, 'sol-de-verao.mp4');
  assert.match(corpo.endereco, /\/video\/sol-de-verao\.mp4$/);
  assert.ok(STORAGE.dados.has('manitinha-videos/sol-de-verao.mp4'), 'gravou com o prefixo');
  assert.equal(STORAGE.dados.get('manitinha-videos/sol-de-verao.mp4').opcoes.httpMetadata.contentType, 'video/mp4');
});

test('página HTML do Drive NUNCA é gravada como se fosse vídeo', async t => {
  const STORAGE = balde();
  t.mock.method(globalThis, 'fetch', async () => respostaFalsa('text/html', '<html>Não foi possível verificar</html>'));
  const r = await onRequestPost({ request: pedido({ nome: 'sol', link: LINK }), env: comSessao({ STORAGE }) });
  assert.equal(r.status, 502);
  assert.match((await r.json()).error, /qualquer pessoa com o link/);
  assert.equal(STORAGE.dados.size, 0, 'nada pode ter sido gravado');
});

test('link sem id e vídeo grande demais são recusados antes de gravar', async t => {
  const STORAGE = balde();
  t.mock.method(globalThis, 'fetch', async () => new Response(new Uint8Array([1]), {
    status: 200, headers: { 'content-type': 'video/mp4', 'content-length': String(400 * 1024 * 1024) },
  }));
  const semId = await onRequestPost({ request: pedido({ nome: 'sol', link: 'nada' }), env: comSessao({ STORAGE }) });
  assert.equal(semId.status, 400);
  const grande = await onRequestPost({ request: pedido({ nome: 'sol', link: LINK }), env: comSessao({ STORAGE }) });
  assert.equal(grande.status, 413);
  assert.equal(STORAGE.dados.size, 0);
});

test('sem sessão não importa nem lista', async () => {
  const semCookie = new Request('https://exemplo/api/admin/manitinha-videos', { method: 'POST', body: '{}' });
  const r = await onRequestPost({ request: semCookie, env: { STORAGE: balde() } });
  assert.equal(r.status, 401);
});

test('a lista mostra o que já foi importado, com o endereço público', async () => {
  const STORAGE = balde();
  await STORAGE.put('manitinha-videos/sol-de-verao.mp4', new Uint8Array(10), {});
  await STORAGE.put('outra-coisa/nao-e-video.txt', new Uint8Array(3), {});
  const corpo = await (await listarVideos({ request: pedido(null, 'GET'), env: comSessao({ STORAGE }) })).json();
  assert.equal(corpo.videos.length, 1, 'só o prefixo da Manitinha');
  assert.equal(corpo.videos[0].nome, 'sol-de-verao');
});

test('servir o vídeo: inteiro, por pedaço e com nome inválido', async () => {
  const STORAGE = balde();
  await STORAGE.put('manitinha-videos/sol.mp4', new Uint8Array([...Array(100).keys()]), {});
  const env = { STORAGE };
  const pede = (arquivo, range) => servir({
    params: { arquivo }, env,
    request: new Request('https://exemplo/video/' + arquivo, { headers: range ? { range } : {} }),
  });

  const todo = await pede('sol.mp4');
  assert.equal(todo.status, 200);
  assert.equal(todo.headers.get('accept-ranges'), 'bytes');
  assert.equal(todo.headers.get('content-type'), 'video/mp4');
  assert.equal(todo.headers.get('x-content-type-options'), 'nosniff');

  const pedaco = await pede('sol.mp4', 'bytes=10-19');
  assert.equal(pedaco.status, 206);
  assert.equal(pedaco.headers.get('content-range'), 'bytes 10-19/100');
  assert.equal(pedaco.headers.get('content-length'), '10');

  const ateOFim = await pede('sol.mp4', 'bytes=90-');
  assert.equal(ateOFim.headers.get('content-range'), 'bytes 90-99/100');
  const ultimos = await pede('sol.mp4', 'bytes=-10');
  assert.equal(ultimos.headers.get('content-range'), 'bytes 90-99/100');

  assert.equal((await pede('sol.mp4', 'bytes=500-600')).status, 416);
  assert.equal((await pede('nao-existe.mp4')).status, 404);
  // Nada de sair do prefixo nem de servir outro tipo de arquivo.
  for (const ruim of ['../segredo.mp4', 'sol.txt', 'pasta/sol.mp4', 'SOL.mp4']) {
    assert.equal((await pede(ruim)).status, 404, ruim);
  }
});
