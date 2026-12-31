// O Drive do dono pela Manitinha: so na Secretaria, so leitura, e a foto vai junto com a previa. Nenhum teste toca a rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { arquivosParaMandar, guardarFotosDoDrive, verDrive } from '../workers/mcp/manitinha-drive.js';
import { prepararPublicacao } from '../workers/mcp/manitinha-instagram.js';
import { TODAS_LEITURAS } from '../workers/mcp/permissoes.js';
import { handleRpc } from '../workers/mcp/mcp.js';

const d1 = d => ({ d, prepare: q => { let v = []; const o = { bind: (...x) => { v = x.map(y => (y === undefined ? null : y)); return o; }, first: async () => d.prepare(q).get(...v) ?? null, all: async () => ({ results: d.prepare(q).all(...v) }), run: async () => ({ meta: { changes: Number(d.prepare(q).run(...v).changes) } }) }; return o; } });
const ID = '11111111-2222-4333-8444-555555555555';
const jpeg = (l, a) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, a >> 8, a & 255, l >> 8, l & 255, 3, 0, 0, 0]).buffer;

function ambiente(resultado, { erro = null, foto = jpeg(1080, 1350), esforco = 'secretaria', dono = 1 } = {}) {
  const h = new DatabaseSync(':memory:'), c = new DatabaseSync(':memory:');
  h.exec('CREATE TABLE mcp_tool_blocked (tool TEXT); CREATE TABLE mcp_audit (kind, tool, detail, subject)');
  c.exec(`CREATE TABLE manitinha_drive (id TEXT, pedido TEXT, tipo TEXT, dados TEXT, situacao TEXT DEFAULT 'a_fazer', resultado TEXT, erro TEXT);
    CREATE TABLE manitinha_provas (id TEXT, conversa TEXT, situacao TEXT, resposta TEXT, tentou TEXT);
    CREATE TABLE manitinha_pedidos (id TEXT, phone TEXT, do_dono INTEGER, situacao TEXT, texto TEXT, ultima_ts INTEGER, iniciativa TEXT, esforco TEXT);
    INSERT INTO manitinha_pedidos VALUES ('${ID}', '1', ${dono}, 'aguardando_texto', NULL, 1, NULL, '${esforco}');`);
  const apagadas = [], guardadas = [], chamadas = [];
  globalThis.fetch = async (u, o) => { chamadas.push([String(u), o.body]); c.prepare('UPDATE manitinha_drive SET situacao = ?, resultado = ?, erro = ?').run(erro ? 'erro' : 'feito', JSON.stringify(resultado), erro); return new Response('{}'); };
  return { DB: d1(h), CRM_DB: d1(c), CRM_URL: 'https://crm.teste', apagadas, guardadas, chamadas, SECRETARIA: esforco === 'secretaria',
    CRM_ARQUIVOS: { get: async () => ({ arrayBuffer: async () => foto, httpMetadata: { contentType: 'image/jpeg' } }), delete: async k => { apagadas.push(k); } }, HUB_MIDIA: { put: async k => { guardadas.push(k); } } };
}

test('ver pasta: só o id sai pela rede, a foto abre e é apagada depois', async () => {
  const env = ambiente({ pasta_id: 'root', proxima: 'P2', faltam_fotos_desde: 6, itens: [{ id: 'pasta1', nome: 'Manitinha', tipo: 'pasta' }, { id: 'foto1', nome: 'a.png', tipo: 'image/png', tamanho: 2e6, arquivo: 'manitinha/drive/x-0' }] });
  const r = await verDrive(env, ID, { pasta: 'Manitinha' }), lido = JSON.parse(r.text);
  assert.deepEqual(Object.keys(JSON.parse(env.chamadas[0][1])), ['id']); assert.equal(env.chamadas[0][0], 'https://crm.teste/api/manitinha/drive');
  assert.deepEqual(lido.itens.map(i => [i.id, i.tipo, i.foto]), [['pasta1', 'pasta', undefined], ['foto1', 'foto', 1]]);
  assert.equal(r.anexos.length, 2); assert.deepEqual(env.apagadas, ['manitinha/drive/x-0']); assert.equal(lido.mais_itens, 'P2'); assert.match(lido.ha_mais_fotos, /6/);
});

test('fotos: abre as novas, lembra quais viu e diz a conta certa', async () => {
  const foto = (n, x = {}) => ({ id: `foto${n}`, chave: `h${n}`, nome: `${n}.png`, pasta: 'Manitinha', subiu: '2026-12-29T21:00:00Z', arquivo: `manitinha/drive/x-${n}`, ...x });
  const env = ambiente({ fotos: [foto(1), foto(2), foto(3, { arquivo: undefined })], total: 70, repetidas: 4, por_ver: 60, achadas: 60, pastas: 5, proximo: 16 });
  env.CRM_DB.d.exec('CREATE TABLE manitinha_fotos_vistas (chave TEXT PRIMARY KEY, arquivo TEXT, descricao TEXT)');
  const r = await verDrive(env, ID, { pasta: 'Manitinha', fotos: true }), lido = JSON.parse(r.text);
  assert.deepEqual([lido.total_de_fotos, lido.abertas_agora, lido.ainda_nao_vistas, r.anexos.length], [70, 2, 58, 4]);
  assert.match(lido.como_ver_mais, /fotos_desde: 1$/); assert.equal(lido.fotos[0].subiu_em, '2026-12-29 17:00'); assert.equal(lido.fotos[2].nao_deu_para_abrir, true);
  await guardarFotosDoDrive(env.CRM_DB, [{ id: 'foto1', texto: 'De costas no mirante' }, { id: 'foto3', texto: 'inventada' }]);
  assert.deepEqual(env.CRM_DB.d.prepare('SELECT chave, descricao FROM manitinha_fotos_vistas ORDER BY chave').all().map(x => [x.chave, x.descricao]), [['h1', 'De costas no mirante'], ['h2', null]]);
});

test('mais de uma pasta: pergunta; erro do Drive e permissão desligada: diz', async () => {
  assert.match(await verDrive(ambiente({ mais_de_uma_pasta: [{ pasta_id: 'a', nome: 'Fotos' }] }), ID, { pasta: 'foto' }), /mais de uma pasta/);
  await assert.rejects(verDrive(ambiente(null, { erro: 'Não achei pasta' }), ID, {}), /Não achei pasta/);
  const env = ambiente({ itens: [] }); env.DB.d.exec("INSERT INTO mcp_tool_blocked VALUES ('ler.google.drive')");
  await assert.rejects(verDrive(env, ID, {}), /desligou/); assert.equal(env.chamadas.length, 0); assert.ok(TODAS_LEITURAS.some(l => l.tool === 'ler.google.drive'));
});

test('cliente ou outra rotina nunca chega ao Drive', async () => {
  for (const x of [{ dono: 0 }, { esforco: 'alto' }, { esforco: 'medio' }]) {
    const env = ambiente({ itens: [] }, x);
    const { result } = await handleRpc({ id: 1, method: 'tools/call', params: { name: 'manitinha_consultar', arguments: { id: ID, consulta: 'drive' } } }, env, { subject: 'x' }, 'manitinha');
    assert.equal(result.isError, true); assert.equal(env.chamadas.length, 0);
  }
  await assert.rejects(arquivosParaMandar(ambiente(null), ['abcde'], [], false), /Secretária/);
});

test('publicar do Drive: a prévia diz qual e leva a foto; formato que o Instagram recusa não passa', async () => {
  const env = ambiente({ nome: 'praia.png', arquivo: 'manitinha/drive/x' }), d = { perfil: 'manitinhaa', legenda: 'Oi', foto_do_drive: 'foto1' };
  const p = await prepararPublicacao(env, d, { id: ID });
  assert.match(p.preview, /do seu Drive.*praia\.png/); assert.equal(p.payload.drive, 'foto1'); assert.deepEqual(env.guardadas, [p.payload.chave]);
  assert.deepEqual(await arquivosParaMandar(env, ['foto1', 'doc22'], ['foto1'], true), ['foto1', 'doc22']);
  await assert.rejects(prepararPublicacao(ambiente({ nome: 'a', arquivo: 'manitinha/drive/x' }, { foto: jpeg(1080, 1920) }), d, { id: ID }), /não aceita no feed/);
  await assert.rejects(prepararPublicacao(ambiente(null, { esforco: 'alto' }), d, { id: ID }), /não vê o Drive/);
  await assert.rejects(prepararPublicacao(env, { ...d, id_da_foto: 'x' }, { id: ID }), /só um/);
});

test('assistir: ela recebe o que aparece em cada vídeo, sabe o que falta ver, e a prévia diz qual é', async () => {
  const nota = { resumo: 'Mascote de body verde', aparencia: 'Personagem 3D', cenas: [{ segundo: 1.4, o_que: 'acena' }], fala: 'Oi!', texto_na_tela: '', problemas: ['fala cortada no fim'] };
  const env = ambiente({ total: 3, faltam: 1, videos: [{ id: 'video1', nome: 'a.mp4', pasta: '', subiu: '2026-12-30T12:00:00Z', segundos: 20, nota }, { id: 'video2', nome: 'b.mp4', motivo: 'o vídeo passa de 200 MB' }, { id: 'video3', nome: 'c.mp4', por_ver: true }] });
  const r = JSON.parse(await verDrive(env, ID, { videos: true, busca: 'body verde' }));
  assert.deepEqual([r.videos[0].o_que_aparece, r.videos[0].cenas[0], r.videos[0].defeitos[0], r.videos[0].subiu_em], ['Mascote de body verde', '1s: acena', 'fala cortada no fim', '2026-12-30 08:00']);
  assert.equal(r.videos[1].motivo, 'o vídeo passa de 200 MB'); assert.equal(r.videos[2].o_que_aparece, undefined); assert.match(r.como_ver_mais, /Repita/);
  await assert.rejects(verDrive(env, ID, { video_id: '../x' }), /video_id/);
  const p = ambiente({ nome: 'a.mp4', chave: 'hub-midia/instagram/a.mp4', segundos: 20, tamanho: 9e6 }), d = { perfil: 'manitinhaa', formato: 'reel', video_do_drive: 'video1' };
  assert.match((await prepararPublicacao(p, d, { id: ID })).preview, /Ainda não assisti/);
  p.CRM_DB.d.exec("CREATE TABLE manitinha_videos (arquivo TEXT, estado TEXT, nota TEXT)"); p.CRM_DB.d.prepare("INSERT INTO manitinha_videos VALUES ('video1', 'pronta', ?)").run(JSON.stringify(nota));
  assert.match((await prepararPublicacao(p, d, { id: ID })).preview, /O que aparece: Mascote de body verde/);
});
