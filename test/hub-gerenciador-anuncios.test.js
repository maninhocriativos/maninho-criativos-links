// O gerenciador da Manitinha: limite de gasto, público, datas, anúncio, destinos e comparação. Meta simulada, com memória.
import test from 'node:test';
import assert from 'node:assert/strict';
import { comecoDoDia, fimDoDia, hojeEm, somarDias } from '../hub/functions/api/_anuncios.js';
import { cifrar } from '../hub/functions/api/_cripto.js';
import { contextoDoToken } from '../hub/functions/api/_instagram.js';
import { orcamentosLigados, projetar } from '../hub/functions/api/_limites.js';
import { executarPedido } from '../hub/functions/api/_pedidos.js';
import { descreverAlvo, essencia, montarAlvo } from '../hub/functions/api/_publicos.js';
import { compararAnuncios } from '../hub/functions/api/_vigia.js';
import {
  criarCampanha, criarPublico, editarAnuncio, mudarAnuncio, mudarLimites, prepararCampanha, prepararEdicaoDeAnuncio, prepararLimites, prepararMudancaDeAnuncio, prepararPausaDeAnuncio, prepararPublico, verAnuncios, verPublicos,
} from '../workers/mcp/manitinha-anuncios.js';
import { ambienteDeTeste, configurarApp } from './helpers/hub-ambiente.mjs';

const FUSO = 'America/Manaus', HOJE = hojeEm(FUSO), em = n => somarDias(HOJE, n);
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 5, 70, 4, 56, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]).buffer;

async function cenario({ limites = [5000, 100000], whats = true } = {}) {
  const env = ambienteDeTeste();
  await configurarApp(env);
  const { id: empresa } = await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS mcp_tool_blocked (tool TEXT)').run();
  const { id } = await env.DB.prepare(
    `INSERT INTO hub_authorizations (company_id, app_slug, ambiente, meta_app_id, config_id, client_business_id, token_cifra, token_iv, token_versao_chave, token_aad, token_origem, status)
     VALUES (?, 'anuncios', ?, '1234567890', '', 'x', '', '', 1, '', 'teste_manual', 'autorizado') RETURNING id`).bind(empresa, env.HUB_AMBIENTE).first();
  const c = await cifrar(env, 'chave-de-mentira', contextoDoToken({ id, ambiente: env.HUB_AMBIENTE, meta_app_id: '1234567890', company_id: empresa }));
  await env.DB.prepare('UPDATE hub_authorizations SET token_cifra = ?, token_iv = ?, token_versao_chave = ?, token_aad = ? WHERE id = ?').bind(c.cifra, c.iv, c.versao_chave, c.aad, id).run();
  const { id: conta } = await env.DB.prepare(`INSERT INTO hub_ad_accounts (authorization_id, company_id, ambiente, conta_id, nome, sincronizado_em) VALUES (?, ?, ?, '900', 'Conta', datetime('now')) RETURNING id`).bind(id, empresa, env.HUB_AMBIENTE).first();
  if (limites) await env.DB.prepare('INSERT INTO hub_ad_limites (account_id, dia_centavos, mes_centavos) VALUES (?, ?, ?)').bind(conta, ...limites).run();
  const guardadas = new Map();
  env.MIDIA = env.HUB_MIDIA = { put: async (k, v) => { guardadas.set(k, v); }, delete: async k => { guardadas.delete(k); }, get: async k => (guardadas.has(k) ? { arrayBuffer: async () => guardadas.get(k) } : null) };
  env.CRM_ARQUIVOS = { get: async () => ({ size: 21, arrayBuffer: async () => jpeg }) };
  env.CRM_DB = { prepare: () => ({ bind: () => ({ first: async () => ({ id: 'F1', phone: '5500', timestamp: 1767000000 }) }) }) };
  env.HUB_URL = 'https://hub.teste';
  const item = (o) => ({ account_id: '900', status: 'ACTIVE', effective_status: 'ACTIVE', ...o });
  const o = {
    1: item({ id: '1', name: 'Logo', daily_budget: '2000' }),
    11: item({ id: '11', name: 'Conjunto', campaign_id: '1', destination_type: 'INSTAGRAM_DIRECT', start_time: comecoDoDia(em(-3), FUSO), end_time: fimDoDia(em(5), FUSO),
      targeting: { age_min: 18, age_max: 65, age_range: [18, 65], geo_locations: { cities: [{ key: '246', name: 'Manaus', region: 'Amazonas' }], location_types: ['home', 'recent'] }, publisher_platforms: ['instagram'], instagram_positions: ['stream'], targeting_automation: { advantage_audience: 0 } } }),
    111: item({ id: '111', name: 'Anúncio', campaign_id: '1', adset_id: '11', creative: { id: '500', object_story_spec: { page_id: '9', instagram_user_id: '99', link_data: { message: 'Texto antigo', image_hash: 'VELHA', link: 'https://loja.com/', call_to_action: { type: 'LEARN_MORE', value: { link: 'https://loja.com/' } } } } } }),
    800: item({ id: '800', name: 'Clientes', subtype: 'CUSTOM', delivery_status: { code: 200 }, approximate_count_lower_bound: 1000, approximate_count_upper_bound: 1200 }),
    801: item({ id: '801', name: 'De outra conta', account_id: '222' }),
  };
  const m = { o, posts: [], salvo: { id: '700', name: 'Donos de loja', targeting: { age_min: 25, age_max: 50, geo_locations: { countries: ['BR'] }, flexible_spec: [{ interests: [{ id: '60', name: 'Varejo' }] }], publisher_platforms: ['facebook'] } }, ignorar: false };
  const INTERESSES = [{ id: '61', name: 'Design gráfico', audience_size_lower_bound: 1000, audience_size_upper_bound: 2000 }, { id: '62', name: 'Design de interiores' }];
  env.FETCH = async (url, op = {}) => {
    const u = new URL(url), fim = u.pathname.split('/').pop(), q = k => u.searchParams.get(k), dar = (corpo, s = 200) => new Response(JSON.stringify(corpo), { status: s });
    if (op.method === 'POST') {
      const corpo = JSON.parse(op.body);
      m.posts.push([fim, corpo]);
      if (o[fim]) {
        if (!m.ignorar) { const { creative, ...r } = corpo; Object.assign(o[fim], r, r.status ? { effective_status: r.status } : {}, creative ? { creative: { id: creative.creative_id } } : {}); }
        return dar({ success: true });
      }
      const novo = { adimages: null, adcreatives: '501', campaigns: '2', adsets: '22', ads: '222', customaudiences: '802' }[fim];
      if (fim === 'adimages') return dar({ images: { a: { hash: 'NOVA' } } });
      if (fim === 'campaigns') o[2] = item({ id: '2', ...corpo, effective_status: corpo.status, daily_budget: String(corpo.daily_budget) });
      if (fim === 'customaudiences') o[802] = item({ id: '802', name: corpo.name, delivery_status: { code: 300 }, operation_status: { code: 441 } });
      return novo ? dar({ id: novo }) : dar({ error: { code: 100, message: 'rota' } }, 400);
    }
    if (fim === 'search') return dar({ data: q('type') === 'adinterestvalid' ? INTERESSES.filter(i => q('interest_fbid_list').includes(i.id)).map(i => ({ ...i, valid: true })) : q('type') === 'adinterest' ? (/design/i.test(q('q')) ? INTERESSES : []) : [{ key: '246', name: 'Manaus', type: 'city', region: 'Amazonas', country_code: 'BR' }] });
    if (fim === 'accounts') return dar({ data: [{ id: '9', name: 'Maninho Criativos', instagram_business_account: { id: '99', username: 'maninhocriativos' } }] });
    if (fim === '9') return whats === null ? dar({ error: { code: 10, message: 'x' } }, 400) : dar({ id: '9', has_whatsapp_number: whats });
    if (fim === 'act_900') return dar({ account_status: 1, funding_source: '5' });
    if (fim === 'saved_audiences') return dar({ data: [m.salvo] });
    if (fim === 'customaudiences') return dar({ data: [o[800]] });
    if (fim === 'insights') return dar({ data: [] });
    const grupo = { campaigns: x => !x.campaign_id && x.daily_budget, adsets: x => x.campaign_id && !x.adset_id, ads: x => x.adset_id }[fim];
    if (grupo) return dar({ data: Object.values(o).filter(grupo) });
    return o[fim] ? dar(o[fim]) : dar({ error: { code: 100, message: 'nada' } }, 400);
  };
  const antes = globalThis.fetch;
  globalThis.fetch = async (url, op) => { assert.equal(String(url), 'https://hub.teste/api/interno/pedido'); await executarPedido(env, JSON.parse(op.body).id); return new Response('{}'); };
  return { env, m, conta, fim: () => { globalThis.fetch = antes; } };
}
const cena = (nome, op, fn) => test(nome, async () => { const c = await cenario(op); try { await fn(c); } finally { c.fim(); } });
const NOVA = { nome: 'Sites', texto_do_anuncio: 'Seu site pronto.', valor: 20, dias: 5, cidades: ['Manaus, Amazonas'], id_da_foto: 'F1' };

test('a projeção soma orçamento por dia, mês atual e mês que vem', () => {
  const conj = x => ({ ligada: true, anuncios: [], ...x });
  const campanhas = [
    { id: 'a', ligada: true, orcamento: { tipo: 'diario', centavos: 1000 }, conjuntos: [conj({ termina: '2027-02-03T23:59:00-0400' })] },
    { id: 'b', ligada: true, orcamento: null, conjuntos: [conj({ orcamento: { tipo: 'total', centavos: 9000, resta: 3000 }, termina: '2027-01-31T23:59:00-0400' }), conj({ ligada: false, orcamento: { tipo: 'diario', centavos: 9999 } })] },
    { id: 'c', ligada: true, orcamento: { tipo: 'diario', centavos: 7777 }, conjuntos: [conj({ termina: '2027-01-01T00:00:00-0400' })] },
    { id: 'd', ligada: false, orcamento: { tipo: 'diario', centavos: 7777 }, conjuntos: [conj({})] },
  ];
  const l = orcamentosLigados(campanhas, { hoje: '2027-01-29', fuso: FUSO });
  assert.deepEqual(l.map(x => [x.campanha, x.porDia, x.ate]), [['a', 1000, '2027-02-03'], ['b', 1000, '2027-01-31']]);
  const p = projetar(l, { antes: 500, deHoje: new Map([['a', 1200], ['c', 300]]) }, '2027-01-29');
  // Hoje: a já gastou 1200 (mais que o orçamento), b ainda pode 1000, c parou mas gastou 300. Faltam 2 dias no mês.
  assert.deepEqual(p, { dia: 2000, hoje: 2500, mes: 500 + 2500 + 4000, proximo: 3000 });
});

cena('sem limite definido, nada que gaste passa; pausar e reduzir sempre passam', { limites: null }, async ({ env, m }) => {
  await assert.rejects(prepararCampanha(env, NOVA, { id: 'x' }), /Ainda não há limite de gasto/);
  await assert.rejects(prepararMudancaDeAnuncio(env, { campanha_id: '1', mudanca: 'orcamento', valor: 21 }), /Ainda não há limite/);
  await mudarAnuncio(env, (await prepararMudancaDeAnuncio(env, { campanha_id: '1', mudanca: 'orcamento', valor: 10 })).payload);
  await mudarAnuncio(env, (await prepararPausaDeAnuncio(env, { campanha_id: '1' })).payload);
  assert.equal(m.o[1].status, 'PAUSED');
  await assert.rejects(prepararMudancaDeAnuncio(env, { campanha_id: '1', mudanca: 'ativar' }), /Ainda não há limite/);
  assert.match(JSON.parse(await verAnuncios(env, {})).limite_de_gasto, /AINDA NÃO DEFINIDO/);
  await assert.rejects(prepararLimites(env, { limite_dia: 50 }), /preciso dos dois/);
  await assert.rejects(prepararLimites(env, { limite_dia: 50, limite_mes: 40 }), /maior que o do dia/);
  const p = await prepararLimites(env, { limite_dia: 50, limite_mes: 1000 });
  assert.match(p.preview, /R\$ 50,00 por dia e R\$ 1.000,00 por mês/);
  assert.match(await mudarLimites(env, p.payload), /limite de gasto salvo/);
  assert.match(JSON.parse(await verAnuncios(env, {})).limite_de_gasto, /R\$ 50,00 por dia/);
  assert.match((await prepararMudancaDeAnuncio(env, { campanha_id: '1', mudanca: 'ativar' })).preview, /Limite: com isso, até R\$ 10,00 por dia/);
});

cena('o servidor recusa o que passa do dia ou do mês, na prévia e de novo na hora', { limites: [5000, 100000] }, async ({ env, m, conta }) => {
  await assert.rejects(prepararCampanha(env, { ...NOVA, valor: 31 }, { id: 'x' }), /um dia pode chegar a R\$ 51,00/);
  const p = await prepararCampanha(env, { ...NOVA, valor: 30 }, { id: 'x' });
  // Alguém aumentou a outra campanha entre a prévia e o sim.
  m.o[1].daily_budget = '2500';
  await assert.rejects(criarCampanha(env, p.payload), /Passa do limite de gasto/);
  assert.equal(m.posts.length, 0);
  m.o[1].daily_budget = '2000';
  // Já saiu bastante neste mês, por campanha que nem existe mais.
  await env.DB.prepare(`INSERT INTO hub_ad_dias (account_id, dia, ad_id, gasto_centavos) VALUES (?, ?, 'velho', 99000)`).bind(conta, `${HOJE.slice(0, 7)}-01`).run();
  await assert.rejects(prepararMudancaDeAnuncio(env, { campanha_id: '1', mudanca: 'orcamento', valor: 40 }), /limite por (dia|mês)/);
});

cena('número velho sem conseguir reler: não libera gasto', {}, async ({ env }) => {
  await env.DB.prepare(`UPDATE hub_ad_accounts SET sincronizado_em = datetime('now', '-3 hours')`).run();
  const orig = env.FETCH;
  env.FETCH = async (url, op) => (url.includes('/insights') ? new Response('{"error":{"code":2,"message":"fora"}}', { status: 500 }) : orig(url, op));
  await assert.rejects(prepararCampanha(env, NOVA, { id: 'x' }), /quanto já foi gasto/);
  env.FETCH = orig;
  await env.DB.prepare('UPDATE hub_ad_accounts SET sincronizando_em = NULL').run();
  await prepararCampanha(env, NOVA, { id: 'x' });
});

cena('campanha para site e para WhatsApp, com interesse, público e salvo', {}, async ({ env, m }) => {
  await assert.rejects(prepararCampanha(env, { ...NOVA, destino: 'site' }, { id: 'x' }), /link_do_site/);
  await assert.rejects(prepararCampanha(env, { ...NOVA, destino: 'site', link_do_site: 'http://a.com' }, { id: 'x' }), /https/);
  await assert.rejects(prepararCampanha(env, { ...NOVA, interesses: ['Design'] }, { id: 'x' }), /Parecidos: Design gráfico; Design de interiores/);
  await assert.rejects(prepararCampanha(env, { ...NOVA, publicos_incluir: ['801'] }, { id: 'x' }), /não é desta conta/);
  const p = await prepararCampanha(env, { ...NOVA, destino: 'site', link_do_site: 'https://loja.com/a', interesses: ['design grafico', '62'], publicos_excluir: ['800'] }, { id: 'x' });
  for (const t of [/saiba mais, abre https:\/\/loja.com\/a/, /Interesses: Design .* ou Design /, /Menos quem está em: Clientes/, /PAUSADA/]) assert.match(p.preview, t);
  await criarCampanha(env, p.payload);
  const de = rota => m.posts.filter(x => x[0] === rota).at(-1)[1];
  assert.equal(de('campaigns').objective, 'OUTCOME_TRAFFIC'); assert.equal(de('campaigns').status, 'PAUSED');
  const j = de('adsets');
  assert.deepEqual([j.destination_type, j.optimization_goal, j.promoted_object], ['WEBSITE', 'LINK_CLICKS', undefined]);
  assert.deepEqual(j.targeting.flexible_spec[0].interests.map(i => i.id).sort(), ['61', '62']);
  assert.deepEqual([j.targeting.excluded_custom_audiences, j.targeting.targeting_automation], [[{ id: '800' }], { advantage_audience: 0 }]);
  assert.deepEqual([de('adcreatives').object_story_spec.link_data.link, de('adcreatives').object_story_spec.link_data.call_to_action.type], ['https://loja.com/a', 'LEARN_MORE']);

  const w = await prepararCampanha(env, { ...NOVA, nome: 'Zap', cidades: undefined, destino: 'whatsapp', publico_salvo: '700' }, { id: 'x' });
  assert.match(w.preview, /Público salvo: Donos de loja\nOnde: Brasil inteiro\nQuem: de 25 a 50 anos.*\nInteresses: Varejo/);
  await criarCampanha(env, w.payload);
  assert.deepEqual([de('adsets').destination_type, de('adsets').promoted_object, de('adsets').targeting.publisher_platforms], ['WHATSAPP', { page_id: '9' }, ['instagram']]);
  assert.equal(de('adcreatives').object_story_spec.link_data.call_to_action.type, 'WHATSAPP_MESSAGE');
  // O salvo mudou depois da prévia.
  const v = await prepararCampanha(env, { ...NOVA, publico_salvo: '700' }, { id: 'x' });
  m.salvo.targeting.age_max = 60;
  const n = m.posts.length;
  await assert.rejects(criarCampanha(env, v.payload), /público salvo mudou/);
  assert.equal(m.posts.length, n);
  m.salvo.targeting.education_statuses = [1];
  await assert.rejects(prepararCampanha(env, { ...NOVA, publico_salvo: '700' }, { id: 'x' }), /não sei copiar/);
});

cena('Página sem WhatsApp ligado: recusa e explica', { whats: false }, async ({ env }) => assert.rejects(prepararCampanha(env, { ...NOVA, destino: 'whatsapp' }, { id: 'x' }), /não tem WhatsApp ligado/));
cena('não deu para conferir o WhatsApp: avisa na prévia', { whats: null }, async ({ env }) => assert.match((await prepararCampanha(env, { ...NOVA, destino: 'whatsapp' }, { id: 'x' })).preview, /não consegui conferir se o WhatsApp/));

cena('editar público: só muda o que ele pediu e confere na Meta', {}, async ({ env, m }) => {
  const muda = d => prepararEdicaoDeAnuncio(env, { campanha_id: '1', o_que_muda: 'publico', ...d }, { id: 'x' });
  await assert.rejects(muda({}), /Diga o que muda/);
  await assert.rejects(muda({ idade_min: 18 }), /Já está assim/);
  const p = await muda({ interesses: ['61'], idade_min: 25 });
  assert.match(p.preview, /HOJE\nOnde: Manaus, Amazonas\nQuem: de 18[\s\S]*VAI FICAR\nOnde: Manaus, Amazonas\nQuem: de 25[\s\S]*Interesses: Design gráfico/);
  assert.equal(m.posts.length, 0);
  assert.match(await editarAnuncio(env, p.payload), /mudou, confirmado/);
  const t = m.posts[0][1].targeting;
  assert.deepEqual([m.posts[0][0], t.geo_locations.cities, t.instagram_positions, t.age_min, t.age_range], ['11', [{ key: '246' }], ['stream'], 25, undefined]);
  // Mudou na Meta entre a prévia e o sim.
  const q = await muda({ interesses: [] });
  m.o[11].targeting = { ...m.o[11].targeting, age_max: 40 };
  await assert.rejects(editarAnuncio(env, q.payload), /mudou na Meta depois da prévia/);
  // A Meta disse sim, mas não mudou.
  const r = await muda({ genero: 'mulheres' });
  m.ignorar = true;
  await assert.rejects(editarAnuncio(env, r.payload), /não confirmou/);
});

cena('editar datas: estender passa pelo limite, encurtar não', { limites: [2000, 28000] }, async ({ env, m }) => {
  const muda = d => prepararEdicaoDeAnuncio(env, { conjunto_id: '11', o_que_muda: 'datas', ...d }, { id: 'x' });
  await assert.rejects(muda({ comeca_em: em(2) }), /Já começou/);
  await assert.rejects(muda({ termina_em: em(-1) }), /de hoje até/);
  await assert.rejects(muda({ termina_em: em(5) }), /Já está assim/);
  await assert.rejects(muda({ termina_em: em(30) }), /Passa do limite de gasto: com isso, (este mês|o mês que vem)/);
  const p = await muda({ termina_em: em(2) });
  await editarAnuncio(env, p.payload);
  assert.deepEqual(m.posts, [['11', { end_time: fimDoDia(em(2), FUSO) }]]);
});

cena('editar anúncio: nasce outra versão e o anúncio passa a usar', {}, async ({ env, m }) => {
  const muda = d => prepararEdicaoDeAnuncio(env, { anuncio_id: '111', o_que_muda: 'anuncio', ...d }, { id: 'x' });
  await assert.rejects(muda({}), /o que muda no anúncio/);
  const p = await muda({ texto_do_anuncio: 'Texto novo', link_do_site: 'https://loja.com/b', id_da_foto: 'F1' });
  for (const t of [/Texto antigo/, /Texto novo/, /Arte nova: /]) assert.match(p.preview, t);
  await editarAnuncio(env, p.payload);
  assert.deepEqual(m.posts.map(x => x[0]), ['adimages', 'adcreatives', '111']);
  const s = m.posts[1][1].object_story_spec;
  assert.deepEqual([s.page_id, s.link_data.message, s.link_data.image_hash, s.link_data.link, s.link_data.call_to_action.value.link], ['9', 'Texto novo', 'NOVA', 'https://loja.com/b', 'https://loja.com/b']);
  assert.equal(m.o[111].creative.id, '501');
  // Agora a Meta mostra um criativo sem peça nossa, como num post impulsionado.
  await assert.rejects(muda({ texto_do_anuncio: 'Outro' }), /post impulsionado/);
});

cena('públicos: procura interesse, lista e cria o de quem interagiu', {}, async ({ env, m }) => {
  assert.match(await verPublicos(env, { busca: 'design' }), /Design gráfico[\s\S]*1\.000 a 2\.000/);
  const l = await verPublicos(env, {});
  assert.match(l, /Donos de loja/); assert.match(l, /Clientes/);
  const p = await prepararPublico(env, { dias: 90 });
  assert.equal(m.posts.length, 0);
  assert.match(await criarPublico(env, p.payload), /criado, confirmado.*leva um tempo/);
  const regra = JSON.parse(m.posts[0][1].rule).inclusions.rules[0];
  assert.deepEqual([regra.event_sources[0], regra.retention_seconds], [{ id: '99', type: 'ig_business' }, 90 * 86400]);
  await assert.rejects(criarPublico(env, { id: 'outro', perfil: 'maninhocriativos', dias: 90, nome: 'clientes' }), /Já existe/);
});

test('comparação: sugere pausar com números, e com pouca gente não sugere', () => {
  const anuncio = (id, conversa = true) => ({ id: `c${id}`, nome: `C${id}`, ligada: true, conjuntos: [{ ligada: true, conversa, anuncios: [{ id, nome: `A${id}`, ligada: true }] }] });
  const com = (n, semDono = []) => compararAnuncios({ campanhas: Object.keys(n).map(k => anuncio(k)), semDono: new Set(semDono), desde: '2027-01-01', ate: '2027-01-07',
    dias: new Map(Object.entries(n).map(([k, [gasto, conversas]]) => [k, [{ dia: '2027-01-03', gasto, toques: 0, conversas }]])) })[0];
  const r = com({ 1: [3000, 6], 2: [6000, 4], 3: [2500, 0], 4: [600, 0], 5: [2400, 4] });
  assert.equal(r.melhor.anuncio_id, '1');
  assert.deepEqual(r.pausar.map(p => [p.anuncio_id, p.motivo]), [['2', 'mais_caro'], ['3', 'sem_resultado']]);
  assert.deepEqual(com({ 1: [3000, 6], 3: [2500, 0] }, ['2027-01-04']).pausar, []);
  const cedo = com({ 1: [3000, 2], 2: [9000, 0] });
  assert.deepEqual([cedo.cedo, cedo.pausar], [true, []]);
});

test('público: nome não conta, ordem não conta, e o que decide conta', () => {
  const base = { age_min: 18, geo_locations: { cities: [{ key: '2' }, { key: '1' }] }, flexible_spec: [{ interests: [{ id: '5', name: 'a' }], behaviors: [{ id: '7', name: 'Viajantes' }] }] };
  const novo = montarAlvo(base, { interesses: [{ id: '6', nome: 'b' }] });
  assert.deepEqual(novo.flexible_spec, [{ behaviors: [{ id: '7', name: 'Viajantes' }] }, { interests: [{ id: '6', name: 'b' }] }]);
  assert.match(descreverAlvo(novo), /Interesses: Viajantes\nE também: b/);
  assert.equal(essencia(base), essencia({ ...base, geo_locations: { cities: [{ key: '1', name: 'x' }, { key: '2' }], location_types: ['home'] } }));
  assert.notEqual(essencia(base), essencia(novo));
  assert.throws(() => montarAlvo({}, { incluir: [{ id: '1' }], excluir: [{ id: '1' }] }), /mesmo público/);
});
