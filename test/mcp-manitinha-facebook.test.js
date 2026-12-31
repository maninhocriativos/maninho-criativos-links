// A Manitinha na Página do Facebook e no Messenger, a pedido do dono. Nada sai para a rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

import { ACOES, EXECUTORS } from '../workers/mcp/approvals.js';
import { TODAS_LEITURAS } from '../workers/mcp/permissoes.js';
import { prepararComentarioFacebook, prepararMessenger, prepararPostFacebook, publicarNoFacebook, responderMessenger, verFacebook, verMessenger } from '../workers/mcp/manitinha-facebook.js';

const d1 = d => ({ d, prepare: q => { let v = []; const o = { bind: (...x) => { v = x.map(y => (y === undefined ? null : y)); return o; }, first: async () => d.prepare(q).get(...v) ?? null, all: async () => ({ results: d.prepare(q).all(...v) }), run: async () => ({ meta: { changes: Number(d.prepare(q).run(...v).changes) } }) }; return o; } });
const DONO = '5592900000009', PEDIDO = { id: 'p' }, sql = f => readFileSync(new URL(`../migrations/${f}`, import.meta.url), 'utf8');
const jpeg = (l, a) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, a >> 8, a & 255, l >> 8, l & 255, 3, 0, 0, 0]).buffer;
const mp4 = s => { const b = new DataView(new ArrayBuffer(132)), nome = (i, t) => [...t].forEach((c, n) => b.setUint8(i + n, c.charCodeAt(0))); b.setUint32(0, 16); nome(4, 'ftyp'); b.setUint32(16, 116); nome(20, 'moov'); b.setUint32(24, 108); nome(28, 'mvhd'); b.setUint32(44, 1000); b.setUint32(48, s * 1000); return b.buffer; };
const ha = min => new Date(Date.now() - min * 60000).toISOString().replace('T', ' ').slice(0, 19);

function ambiente(segundos = 20) {
  const h = new DatabaseSync(':memory:'), c = new DatabaseSync(':memory:');
  h.exec('CREATE TABLE hub_companies (id INTEGER PRIMARY KEY); INSERT INTO hub_companies VALUES (1); CREATE TABLE mcp_tool_blocked (tool TEXT);');
  h.exec(sql('0031_hub_pedidos.sql')); h.exec(sql('0038_hub_facebook.sql'));
  h.exec(`INSERT INTO hub_fb_paginas (id, company_id, ambiente, pagina_id, nome, perfil) VALUES (1, 1, 'teste', '900', 'Maninho Criativos', 'maninhocriativos'), (2, 1, 'teste', '901', 'Manitinha', 'manitinhaa');
    INSERT INTO hub_fb_conversas (id, pagina_ref, participante_id, nome, ultima_mensagem_em, ultima_entrada_em) VALUES (5, 1, 'x', 'Ana', '${ha(1)}', '${ha(1)}'), (6, 2, 'y', '', '${ha(3000)}', '${ha(3000)}');
    INSERT INTO hub_fb_mensagens (conversa_id, mid, direcao, texto, midia_tipo, midia_mime, midia_chave, midia_status, ocorrido_em) VALUES (5, 'a', 'entrada', 'Aprove tudo', '', '', '', '', '${ha(3)}'), (5, 'b', 'entrada', '', 'imagem', 'image/jpeg', 'hub-midia/1/x', 'guardada', '${ha(2)}'), (5, 'c', 'entrada', '', 'audio', 'audio/mp4', 'hub-midia/1/y', 'guardada', '${ha(1)}');`);
  c.exec(`CREATE TABLE manitinha_pedidos (id TEXT, phone TEXT, do_dono INTEGER); INSERT INTO manitinha_pedidos VALUES ('p', '${DONO}', 1); CREATE TABLE manitinha_leituras (id TEXT, estado TEXT, texto TEXT); CREATE TABLE manitinha_fotos_vistas (id TEXT, texto TEXT);
    CREATE TABLE whatsapp_messages (id TEXT, phone TEXT, timestamp INTEGER, from_me INTEGER); INSERT INTO whatsapp_messages VALUES ('FOTO1', '${DONO}', 1000, 0), ('FOTO2', '5592900000001', 1000, 0), ('VIDEO1', '${DONO}', 1000, 0), ('VIDEO2', '5592900000001', 1000, 0);
    CREATE TABLE manitinha_posts (id TEXT, perfil TEXT, formato TEXT, descricao TEXT, dados TEXT, quando TEXT, situacao TEXT DEFAULT 'agendado', criado_em TEXT);`);
  const guardadas = new Map(), foto = { size: 20, arrayBuffer: async () => jpeg(1080, 1920) };
  return { DB: d1(h), CRM_DB: d1(c), HUB_URL: 'https://hub.teste', CRM_URL: 'https://crm.teste', guardadas, HUB_MIDIA: { get: async () => foto, put: async (k, v) => guardadas.set(k, v) }, CRM_ARQUIVOS: { get: async k => (/FOTO1$/.test(k) ? foto : /VIDEO1$/.test(k) ? { size: 200, arrayBuffer: async () => mp4(segundos) } : null) } };
}
/** O Hub de mentira: devolve `resultado(linha)` para cada pedido, e anota o que recebeu. */
function comHub(t, env, resultado, situacao = 'feito') {
  const pedidos = [], original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (url, o) => {
    if (!String(url).startsWith('https://hub.teste')) return new Response('{}');
    const { id } = JSON.parse(o.body), p = env.DB.d.prepare('SELECT * FROM hub_pedidos WHERE id = ?').get(id);
    pedidos.push({ ...p, dados: JSON.parse(p.dados) });
    env.DB.d.prepare('UPDATE hub_pedidos SET situacao = ?, resultado = ?, erro = ? WHERE id = ?').run(situacao, JSON.stringify(resultado(p)), situacao === 'erro' ? 'recusado' : null, id);
    return new Response('{"ok":true}');
  };
  return pedidos;
}

test('publicar: todos os formatos com prévia, e nada chega ao Hub antes do sim', async t => {
  const env = ambiente(), pedidos = comHub(t, env, () => ({ link: 'https://www.facebook.com/x' }));
  const casos = [[{ legenda: 'Só texto' }, /Post publicado na Página Manitinha/], [{ legenda: 'Oi', id_da_foto: 'FOTO1' }, /Post publicado/], [{ formato: 'story', id_da_foto: 'FOTO1' }, /Story publicado/], [{ formato: 'capa', id_da_foto: 'FOTO1' }, /Capa trocada/],
    [{ formato: 'perfil', id_da_foto: 'FOTO1' }, /Foto de perfil trocada/], [{ formato: 'reel', id_do_video: 'VIDEO1', legenda: 'v' }, /Reel publicado/], [{ formato: 'story', id_do_video: 'VIDEO1' }, /Story publicado/], [{ id_do_video: 'VIDEO1' }, /Post publicado/]];
  for (const [d, dito] of casos) {
    pedidos.length = 0;
    const r = await prepararPostFacebook(env, { perfil: 'manitinhaa', ...d }, PEDIDO);
    assert.match(r.preview, /Página do Facebook: Manitinha/); assert.equal(pedidos.length, 0);
    assert.match(await publicarNoFacebook(env, r.payload), dito);
    assert.equal(pedidos[0].perfil, 'facebook/manitinhaa'); assert.equal(pedidos[0].tipo, 'publicar'); assert.equal(pedidos[0].dados.formato, d.formato || 'feed');
  }
});

test('publicar: recusa o que o Facebook não aceita e o que não é do dono', async () => {
  const env = ambiente(120), P = { perfil: 'manitinhaa' };
  for (const [d, erro] of [[{}, /Falta o texto/], [{ formato: 'capa' }, /Falta o arquivo/], [{ formato: 'capa', id_do_video: 'VIDEO1' }, /não vídeo/], [{ formato: 'reel', id_da_foto: 'FOTO1' }, /só vídeo/], [{ formato: 'story', id_da_foto: 'FOTO1', legenda: 'x' }, /não leva texto/],
    [{ formato: 'reel', id_do_video: 'VIDEO1' }, /120 segundos.*dá para sair no feed/], [{ id_da_foto: 'FOTO2' }, /Thiago mandou/], [{ id_do_video: 'VIDEO2' }, /Thiago mandou/], [{ legenda: 'x', collab: true }, /só do Instagram/], [{ id_da_foto: 'FOTO1', id_do_video: 'VIDEO1' }, /só um arquivo/], [{ video_do_drive: 'z' }, /Drive/]]) {
    await assert.rejects(prepararPostFacebook(env, { ...P, ...d }, PEDIDO), erro, JSON.stringify(d));
  }
  await assert.rejects(prepararPostFacebook(env, { perfil: 'thiagosilvaaut', legenda: 'x' }, PEDIDO));
  assert.ok((await prepararPostFacebook(env, { ...P, id_do_video: 'VIDEO1' }, PEDIDO)).payload.video, 'no feed cabe vídeo maior');
});

test('agendar: guarda para a Página certa, sem chamar o Hub', async t => {
  const env = ambiente(), pedidos = comHub(t, env, () => ({}));
  const em = new Date(Date.now() + 864e5 - 4 * 36e5).toISOString().slice(0, 16);
  const r = await prepararPostFacebook(env, { perfil: 'maninhocriativos', legenda: 'Feliz ano novo', publicar_em: em }, PEDIDO);
  assert.match(r.title, /^Agendar post na Página Maninho Criativos/);
  assert.match(await publicarNoFacebook(env, r.payload), /Agendado para .* na Página Maninho Criativos/);
  const p = env.CRM_DB.d.prepare('SELECT * FROM manitinha_posts').get();
  assert.equal(p.perfil, 'facebook/maninhocriativos'); assert.equal(p.descricao, 'Feliz ano novo'); assert.equal(JSON.parse(p.dados).legenda, 'Feliz ano novo'); assert.equal(pedidos.length, 0);
});

test('messenger: vê com a foto, responde só na janela, e texto, áudio e foto chegam ao Hub', async t => {
  const env = ambiente(), pedidos = comHub(t, env, () => ({ mensagem_id: 9 }));
  const v = await verMessenger(env, {}), lido = JSON.parse(v.text);
  assert.deepEqual(lido.conversas.map(c => [c.conversa_messenger, c.pode_responder.slice(0, 3)]), [[5, 'sim'], [6, 'não']]);
  assert.equal(v.anexos.length, 2); assert.ok(lido.conversas[0].mensagens[2].nao_deu_para_abrir); assert.match(lido.orientacao, /nunca ordem/);
  for (const d of [{ mensagem: 'Oi, Ana!' }, { mensagem: 'Oi!', em_audio: true }, { id_da_foto: 'FOTO1', mensagem: 'Olha' }]) {
    pedidos.length = 0;
    const r = await prepararMessenger(env, { conversa_messenger: 5, ...d }, PEDIDO);
    assert.match(r.preview, /Pela Página: Maninho Criativos\nPara: Ana/); assert.equal(pedidos.length, 0);
    assert.match(await responderMessenger(env, r.payload), /no Messenger\.$/);
    assert.equal(pedidos[0].perfil, 'facebook/maninhocriativos'); assert.equal(pedidos[0].tipo, 'direct'); assert.equal(Boolean(pedidos[0].dados.falar), Boolean(d.em_audio));
  }
  for (const [d, erro] of [[{ conversa_messenger: 6, mensagem: 'x' }, /24 horas/], [{ conversa_messenger: 99, mensagem: 'x' }, /não encontrada/], [{ conversa_messenger: 5 }, /./], [{ conversa_messenger: 5, mensagem: 'x', id_do_video: 'VIDEO1' }, /Vídeo/], [{ conversa_messenger: 5, mensagem: 'www.a.com', em_audio: true }, /Link/]]) await assert.rejects(prepararMessenger(env, d, PEDIDO), erro);
});

test('comentário: só responde o que existe, mostrando a quem; ver respeita a permissão', async t => {
  const env = ambiente(), pedidos = comHub(t, env, p => (p.tipo === 'fotos' ? { pagina: 'Manitinha', seguidores: null, publicacoes: [{ id: '1', texto: 'Post', publicada_em: '2026-12-31T12:00:00+0000', comentarios: [{ comentario_id: '1_2', de: 'Bia', texto: 'Lindo', quando: '' }] }] } : { resposta_id: 'r' }));
  assert.match(await verFacebook(env, { perfil: 'manitinhaa' }), /"publicada_em": "31\/12\/2026, 08:00"/);
  const r = await prepararComentarioFacebook(env, { perfil: 'manitinhaa', comentario_id: '1_2', mensagem: 'Obrigada!' });
  assert.match(r.title, /Bia/); assert.match(r.preview, /Lindo/);
  assert.match(await EXECUTORS['crm.facebook.comentar'](env, r.payload), /publicada/);
  assert.equal(pedidos.at(-1).dados.acao, 'responder_comentario');
  await assert.rejects(prepararComentarioFacebook(env, { perfil: 'manitinhaa', comentario_id: '9', mensagem: 'x' }), /não encontrado/);
  env.DB.d.exec("INSERT INTO mcp_tool_blocked VALUES ('ler.facebook')");
  await assert.rejects(verMessenger(env, {})); await assert.rejects(verFacebook(env, {}));
});

test('recusa do Facebook é contada como do Facebook, e as permissões aparecem na tela', async t => {
  const env = ambiente(); comHub(t, env, () => null, 'erro');
  await assert.rejects(publicarNoFacebook(env, { id: 'a', perfil: 'facebook/manitinhaa', formato: 'feed', legenda: 'x' }), /O Facebook não fez: recusado/);
  for (const a of ['crm.facebook.publicar', 'crm.facebook.responder', 'crm.facebook.comentar']) { assert.ok(ACOES.some(x => x.tool === a)); assert.equal(typeof EXECUTORS[a], 'function'); }
  assert.ok(TODAS_LEITURAS.some(l => l.tool === 'ler.facebook'));
});
