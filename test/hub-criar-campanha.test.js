// A Manitinha cria campanha: sempre pausada, com o que o dono aprovou, e desfaz se falhar no meio. Meta simulada.
import test from 'node:test';
import assert from 'node:assert/strict';
import { hojeEm, somarDias } from '../hub/functions/api/_anuncios.js';
import { criarCampanha as criarNaMeta, subirVideo } from '../hub/functions/api/_criar-campanha.js';
import { cifrar } from '../hub/functions/api/_cripto.js';
import { contextoDoToken } from '../hub/functions/api/_instagram.js';
import { executarPedido } from '../hub/functions/api/_pedidos.js';
import { criarCampanha, prepararCampanha } from '../workers/mcp/manitinha-anuncios.js';
import { ambienteDeTeste, configurarApp } from './helpers/hub-ambiente.mjs';

const HOJE = hojeEm('America/Manaus');
const jpeg = (l, a) => new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, a >> 8, a & 255, l >> 8, l & 255, 3, 0, 0, 0, 0, 0, 0, 0, 0]).buffer;
const MANAUS = { key: '246', name: 'Manaus', type: 'city', region: 'Amazonas', country_code: 'BR' };

const mp4 = s => { const b = new Uint8Array(200), v = new DataView(b.buffer), nome = (i, t) => { for (let k = 0; k < 4; k++) b[i + k] = t.charCodeAt(k); }; v.setUint32(0, 16); nome(4, 'ftyp'); v.setUint32(16, 184); nome(20, 'moov'); v.setUint32(24, 108); nome(28, 'mvhd'); v.setUint32(44, 1000); v.setUint32(48, s * 1000); return b.buffer; };
async function cenario({ recusar = '', cair = '', pagamento = true, status = 'PAUSED', paginas, video = ['ready'] } = {}) {
  const env = ambienteDeTeste();
  await configurarApp(env);
  const { id: empresa } = await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS mcp_tool_blocked (tool TEXT)').run();
  const { id } = await env.DB.prepare(
    `INSERT INTO hub_authorizations (company_id, app_slug, ambiente, meta_app_id, config_id, client_business_id, token_cifra, token_iv, token_versao_chave, token_aad, token_origem, status)
     VALUES (?, 'anuncios', ?, '1234567890', '', 'x', '', '', 1, '', 'teste_manual', 'autorizado') RETURNING id`).bind(empresa, env.HUB_AMBIENTE).first();
  const c = await cifrar(env, 'chave-de-mentira', contextoDoToken({ id, ambiente: env.HUB_AMBIENTE, meta_app_id: '1234567890', company_id: empresa }));
  await env.DB.prepare('UPDATE hub_authorizations SET token_cifra = ?, token_iv = ?, token_versao_chave = ?, token_aad = ? WHERE id = ?').bind(c.cifra, c.iv, c.versao_chave, c.aad, id).run();
  await env.DB.prepare(`INSERT INTO hub_ad_accounts (authorization_id, company_id, ambiente, conta_id, nome, sincronizado_em) VALUES (?, ?, ?, '900', 'Conta', datetime('now'))`).bind(id, empresa, env.HUB_AMBIENTE).run();
  await env.DB.prepare('INSERT INTO hub_ad_limites (account_id, dia_centavos, mes_centavos) SELECT id, 10000, 300000 FROM hub_ad_accounts').run();
  const guardadas = new Map(), feitos = [], apagados = [];
  env.MIDIA = env.HUB_MIDIA = {
    put: async (k, v) => { guardadas.set(k, v); }, delete: async k => { guardadas.delete(k); },
    get: async k => (guardadas.has(k) ? { arrayBuffer: async () => guardadas.get(k) } : null),
  };
  env.CRM_ARQUIVOS = { get: async () => ({ size: 20, arrayBuffer: async () => jpeg(1080, 1350) }) };
  env.CRM_DB = { prepare: () => ({ bind: () => ({ first: async () => ({ id: 'F1', phone: '5500', timestamp: 1767000000 }) }) }) };
  env.HUB_URL = 'https://hub.teste';
  env.FETCH = async (url, op = {}) => {
    const u = new URL(url), fim = u.pathname.split('/').pop(), dar = (corpo, s = 200) => new Response(JSON.stringify(corpo), { status: s });
    if (op.method === 'DELETE') { apagados.push(fim); return dar({ success: true }); }
    if (op.method === 'POST') {
      assert.ok(u.pathname.includes('/act_900/'));
      if (cair === fim) throw new Error('rede');
      feitos.push([fim, JSON.parse(op.body)]);
      if (recusar === fim) return dar({ error: { code: 100, message: 'Invalid parameter', error_user_msg: 'O público é pequeno demais.' } }, 400);
      return dar(fim === 'adimages' ? { images: { 'a.jpg': { hash: 'HASH' } } } : { id: { advideos: '70', adcreatives: '71', campaigns: '72', adsets: '73', ads: '74' }[fim] });
    }
    if (fim === '70') return dar({ id: '70', status: { video_status: video.length > 1 ? video.shift() : video[0] } });
    if (fim === 'thumbnails') return dar({ data: [{ uri: 'https://x.fbcdn.net/1.jpg' }, { uri: 'https://x.fbcdn.net/2.jpg', is_preferred: true }] });
    if (['campaigns', 'adsets', 'ads'].includes(fim)) return dar({ data: [] });
    if (fim === 'accounts') return dar({ data: paginas || [{ id: '8', name: 'Outra' }, { id: '9', name: 'Maninho Criativos', instagram_business_account: { id: '99', username: 'maninhocriativos' } }] });
    if (fim === 'search') return dar({ data: u.searchParams.get('q') === 'Manaus' ? [MANAUS, { ...MANAUS, key: '1', name: 'Manausinho' }] : u.searchParams.get('q') === 'Bonito' ? [{ ...MANAUS, name: 'Bonito', key: '3', region: 'Pernambuco' }, { ...MANAUS, name: 'Bonito', key: '4', region: 'Mato Grosso do Sul' }] : [] });
    if (fim === 'act_900') return dar({ account_status: 1, ...(pagamento ? { funding_source: '5' } : {}) });
    if (fim === '72') return dar({ id: '72', name: feitos.find(f => f[0] === 'campaigns')[1].name, account_id: '900', status, daily_budget: '2000' });
    return dar({ error: { code: 100, message: 'nada' } }, 400);
  };
  return { env, feitos, apagados, guardadas };
}

const PEDIDO = { nome: 'Logotipo', texto_do_anuncio: 'Sua marca merece um logotipo de verdade.', valor: 20, dias: 7, cidades: ['Manaus, Amazonas'], id_da_foto: 'F1' };
async function comHub(env, fazer) {
  const antes = globalThis.fetch;
  globalThis.fetch = async (url, op) => { assert.equal(String(url), 'https://hub.teste/api/interno/pedido'); await executarPedido(env, JSON.parse(op.body).id); return new Response('{}'); };
  try { return await fazer(); } finally { globalThis.fetch = antes; }
}

test('a previa mostra tudo e nada e criado antes do sim; depois nasce pausada', async () => {
  const c = await cenario();
  await comHub(c.env, async () => {
    const p = await prepararCampanha(c.env, PEDIDO, { id: 'x' });
    assert.equal(c.feitos.length, 0);
    for (const t of [/logotipo de verdade/, /Direct do @maninhocriativos/, /Página: Maninho Criativos/, /Onde: Manaus, Amazonas\nQuem: de 18 a 65 anos ou mais, homens e mulheres/, /R\$ 20,00 por dia/, /R\$ 140,00/, /PAUSADA/]) assert.match(p.preview, t);
    assert.equal(p.payload.termina, somarDias(HOJE, 6));
    assert.match(await criarCampanha(c.env, p.payload), /criada e PAUSADA.*R\$ 20,00 por dia/);
    assert.deepEqual(c.feitos.map(f => f[0]), ['adimages', 'adcreatives', 'campaigns', 'adsets', 'ads']);
    const [, criativo, campanha, conjunto] = c.feitos.map(f => f[1]);
    assert.equal(campanha.status, 'PAUSED'); assert.equal(campanha.daily_budget, 2000);
    assert.equal(criativo.object_story_spec.page_id, '9'); assert.equal(criativo.object_story_spec.instagram_user_id, '99');
    assert.equal(criativo.object_story_spec.link_data.image_hash, 'HASH');
    assert.deepEqual(conjunto.targeting.geo_locations, { cities: [{ key: '246' }] });
    assert.equal(conjunto.destination_type, 'INSTAGRAM_DIRECT');
    assert.equal(c.guardadas.size, 0); assert.deepEqual(c.apagados, []);
    // Repetir o mesmo pedido nao cria outra.
    await criarCampanha(c.env, p.payload);
    assert.equal(c.feitos.length, 5);
  });
  assert.equal((await c.env.DB.prepare(`SELECT resultado FROM hub_audit WHERE acao = 'anuncio_criar'`).first()).resultado, 'ok');
});

test('falhou no meio: desfaz so o que criou e conta o motivo; sem resposta, nao afirma nada', async () => {
  const c = await cenario({ recusar: 'adsets' });
  await comHub(c.env, async () => {
    const p = await prepararCampanha(c.env, PEDIDO, { id: 'x' });
    await assert.rejects(criarCampanha(c.env, p.payload), /público é pequeno demais/);
    assert.deepEqual(c.apagados, ['72']);
  });
  const q = await cenario({ cair: 'campaigns' });
  await comHub(q.env, async () => {
    const p = await prepararCampanha(q.env, PEDIDO, { id: 'x' });
    await assert.rejects(criarCampanha(q.env, p.payload), /não confirmou/);
  });
  const ligada = await cenario({ status: 'ACTIVE' });
  ligada.env.FETCH = (orig => async (url, op) => (op?.method === 'POST' && /\/72$/.test(new URL(url).pathname) ? new Response('{"success":true}') : orig(url, op)))(ligada.env.FETCH);
  await comHub(ligada.env, async () => {
    const p = await prepararCampanha(ligada.env, PEDIDO, { id: 'x' });
    await assert.rejects(criarCampanha(ligada.env, p.payload), /não ficou como você aprovou/);
    assert.deepEqual(ligada.apagados, ['72']);
  });
});

test('recusa o que falta, cidade em duvida, video e Pagina fora da chave; avisa sem pagamento', async () => {
  const c = await cenario({ pagamento: false });
  await comHub(c.env, async () => {
    const com = d => prepararCampanha(c.env, { ...PEDIDO, ...d }, { id: 'x' });
    await assert.rejects(com({ valor: undefined }), /pergunte/);
    await assert.rejects(com({ valor: 900 }), /de 6 a 200/);
    await assert.rejects(com({ dias: undefined }), /dias/);
    await assert.rejects(com({ cidades: [] }), /cidades/);
    await assert.rejects(com({ idade_min: 15 }), /18 a 65/);
    await assert.rejects(com({ id_do_video: 'v' }), /só um/);
    await assert.rejects(com({ perfil: 'thiagosilvaaut' }), /perfil/);
    await assert.rejects(com({ cidades: ['Bonito'] }), /mais de uma cidade.*Pernambuco/);
    await assert.rejects(com({ cidades: ['Xyz'] }), /Não achei a cidade/);
    assert.match((await com({ cidades: ['Bonito, Mato Grosso do Sul'] })).preview, /Bonito, Mato Grosso do Sul/);
    const brasil = await com({ cidades: ['Brasil'] });
    assert.match(brasil.preview, /Brasil inteiro/); assert.match(brasil.preview, /não vi forma de pagamento/);
  });
  const sem = await cenario({ paginas: [{ id: '8', name: 'Outra' }] });
  await comHub(sem.env, () => assert.rejects(prepararCampanha(sem.env, PEDIDO, { id: 'x' }), /não alcança a Página ligada ao @maninhocriativos/));
});

const comVideo = c => { c.env.CRM_ARQUIVOS = { get: async () => ({ size: 200, arrayBuffer: async () => mp4(15) }) }; const { id_da_foto, ...resto } = PEDIDO; return { ...resto, id_do_video: 'V1' }; };

test('campanha com video: sobe uma vez, usa a capa da Meta e nasce pausada', async () => {
  const c = await cenario(), pedido = comVideo(c);
  await comHub(c.env, async () => {
    const p = await prepararCampanha(c.env, pedido, { id: 'x' });
    assert.match(p.preview, /^Vídeo: .*15 segundos/); assert.match(p.preview, /Ainda não assisti/); assert.match(p.preview, /PAUSADA/); assert.equal(c.feitos.length, 0);
    assert.match(await criarCampanha(c.env, p.payload), /criada e PAUSADA/);
    assert.deepEqual(c.feitos.map(f => f[0]), ['advideos', 'adcreatives', 'campaigns', 'adsets', 'ads']);
    assert.match(c.feitos[0][1].file_url, /^https:\/\/.*\/midia-publica\//);
    const s = c.feitos[1][1].object_story_spec;
    assert.deepEqual([s.link_data, s.video_data.video_id, s.video_data.image_url, s.video_data.call_to_action.type], [undefined, '70', 'https://x.fbcdn.net/2.jpg', 'INSTAGRAM_MESSAGE']);
    assert.equal(c.feitos[2][1].status, 'PAUSED'); assert.equal(c.guardadas.size, 0);
    await criarCampanha(c.env, p.payload); assert.equal(c.feitos.length, 5);
  });
});

test('campanha com video: Meta demorou ou recusou, nada e criado', async () => {
  const c = await cenario({ video: ['error'] }), pedido = comVideo(c);
  await comHub(c.env, async () => {
    const p = await prepararCampanha(c.env, pedido, { id: 'x' });
    await assert.rejects(criarCampanha(c.env, p.payload), /não conseguiu abrir este vídeo/); assert.deepEqual(c.feitos.map(f => f[0]), ['advideos']);
  });
  const lento = await cenario({ video: ['processing'] }), pede = comVideo(lento); let esperou = 0;
  await comHub(lento.env, async () => {
    const { payload } = await prepararCampanha(lento.env, pede, { id: 'x' }), espera = async ms => { esperou += ms; };
    const empresa = (await lento.env.DB.prepare("SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'").first()).id, conta = await lento.env.DB.prepare("SELECT * FROM hub_ad_accounts").first();
    const comum = { conta: { ...conta, fuso: 'America/Manaus' }, companyId: empresa, graphVersion: 'v24.0' };
    assert.deepEqual(await subirVideo(lento.env, comum, payload, espera), { video_id: '70', pronto: false }); assert.ok(esperou <= 27000);
    await assert.rejects(criarNaMeta(lento.env, comum, { ...payload, video_id: '70' }, espera), /ainda está preparando.*Nada foi criado/);
    await assert.rejects(criarNaMeta(lento.env, comum, payload, espera), /incompletos/);
    assert.deepEqual(lento.feitos.map(f => f[0]), ['advideos']);
  });
});
