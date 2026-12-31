// A Manitinha de olho nas campanhas: quando avisa, quando pausa sozinha e o que só faz com o "sim". Meta simulada.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CONVERSA_INICIADA, hojeEm, somarDias } from '../hub/functions/api/_anuncios.js';
import { cifrar } from '../hub/functions/api/_cripto.js';
import { contextoDoToken } from '../hub/functions/api/_instagram.js';
import { executarPedido } from '../hub/functions/api/_pedidos.js';
import { gastoSemResultado, vigiarAnuncios } from '../hub/functions/api/_vigia.js';
import { mudarAnuncio, mudarLimites, prepararLimites, prepararMudancaDeAnuncio, prepararPausaDeAnuncio, verAnuncios } from '../workers/mcp/manitinha-anuncios.js';
import { ACOES } from '../workers/mcp/approvals.js';
import { ambienteDeTeste, configurarApp, criarEmpresa } from './helpers/hub-ambiente.mjs';

const HOJE = hojeEm('America/Manaus'), dia = n => somarDias(HOJE, -n);

async function ligarConta(env, companyId, contaId) {
  const { id } = await env.DB.prepare(
    `INSERT INTO hub_authorizations (company_id, app_slug, ambiente, meta_app_id, config_id, client_business_id, token_cifra, token_iv, token_versao_chave, token_aad, token_origem, status)
     VALUES (?, 'anuncios', ?, '1234567890', '', 'x', '', '', 1, '', 'teste_manual', 'autorizado') RETURNING id`).bind(companyId, env.HUB_AMBIENTE).first();
  const c = await cifrar(env, 'chave-de-mentira', contextoDoToken({ id, ambiente: env.HUB_AMBIENTE, meta_app_id: '1234567890', company_id: companyId }));
  await env.DB.prepare('UPDATE hub_authorizations SET token_cifra = ?, token_iv = ?, token_versao_chave = ?, token_aad = ? WHERE id = ?').bind(c.cifra, c.iv, c.versao_chave, c.aad, id).run();
  return (await env.DB.prepare(`INSERT INTO hub_ad_accounts (authorization_id, company_id, ambiente, conta_id, nome) VALUES (?, ?, ?, ?, 'Conta') RETURNING id`).bind(id, companyId, env.HUB_AMBIENTE, contaId).first()).id;
}

/** `gastos`: { campanha: [[dias atrás, reais, conversas, toques]] }. Campanha 1 tem conjunto 11 e anúncio 111, e assim por diante. */
async function cenario(gastos, { destino = 'WHATSAPP', situacaoDoAnuncio = 'ACTIVE' } = {}) {
  const env = ambienteDeTeste();
  await configurarApp(env);
  const interna = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS mcp_tool_blocked (tool TEXT)').run();
  const conta = await ligarConta(env, interna, '900');
  await env.DB.prepare('INSERT INTO hub_ad_limites (account_id, dia_centavos, mes_centavos) VALUES (?, 100000, 3000000)').bind(conta).run();
  const m = { gastos, posts: [], fora: false, recusar: false, campanhas: {}, conjuntos: {}, anuncios: {} };
  for (const n of Object.keys(gastos)) {
    m.campanhas[n] = { id: n, name: `Campanha ${n}`, account_id: '900', status: 'ACTIVE', effective_status: 'ACTIVE', daily_budget: '2000' };
    m.conjuntos[n] = { id: `${n}1`, name: 'Conjunto', account_id: '900', status: 'ACTIVE', effective_status: 'ACTIVE', campaign_id: n, destination_type: destino };
    m.anuncios[n] = { id: `${n}11`, name: `Anúncio ${n}`, account_id: '900', status: 'ACTIVE', effective_status: situacaoDoAnuncio, campaign_id: n, adset_id: `${n}1`, campaign: { id: n, name: `Campanha ${n}` }, adset: { id: `${n}1`, name: 'Conjunto' } };
  }
  env.FETCH = async (url, op = {}) => {
    const u = new URL(url), fim = u.pathname.split('/').pop(), dar = (corpo, status = 200) => new Response(JSON.stringify(corpo), { status });
    if (m.fora) return dar({ error: { code: 2, message: 'fora' } }, 500);
    assert.ok(!u.pathname.includes('act_') || u.pathname.includes('act_900'), 'só a conta interna');
    if (op.method === 'POST') {
      const corpo = JSON.parse(op.body);
      m.posts.push({ id: fim, corpo });
      if (m.recusar) return dar({ error: { code: 100, message: 'recusada' } }, 400);
      const alvo = [m.campanhas, m.conjuntos, m.anuncios].flatMap(Object.values).find(x => x.id === fim);
      Object.assign(alvo, corpo.status ? { status: corpo.status, effective_status: corpo.status } : { daily_budget: String(corpo.daily_budget) });
      return dar({ success: true });
    }
    if (fim === 'insights') {
      if (url.includes('publisher_platform')) return dar({ data: [] });
      const { since, until } = JSON.parse(u.searchParams.get('time_range'));
      return dar({ data: Object.entries(m.gastos).flatMap(([n, l]) => l.map(([atras, reais, conversas = 0, toques = 5]) => ({ ad_id: `${n}11`, ad_name: `Anúncio ${n}`, campaign_id: n, campaign_name: `Campanha ${n}`, date_start: dia(atras), spend: String(reais), impressions: '100', clicks: '9', inline_link_clicks: String(toques), actions: conversas ? [{ action_type: CONVERSA_INICIADA, value: String(conversas) }] : [] }))).filter(l => l.date_start >= since && l.date_start <= until) });
    }
    const lista = { campaigns: m.campanhas, adsets: m.conjuntos, ads: m.anuncios }[fim];
    if (lista) return dar({ data: Object.values(lista) });
    const um = [m.campanhas, m.conjuntos, m.anuncios].flatMap(Object.values).find(x => x.id === fim);
    return um ? dar(um) : dar({ error: { code: 100, message: 'nada' } }, 400);
  };
  const rodar = async () => { await env.DB.prepare(`UPDATE hub_ad_vigia SET rodou_em = NULL`).run(); await vigiarAnuncios(env); return avisos(); };
  const avisos = async () => (await env.DB.prepare('SELECT tipo, texto, situacao FROM hub_ad_avisos ORDER BY id').all()).results;
  return { env, conta, interna, m, rodar, avisos };
}
const tipos = l => l.map(a => a.tipo);

test('avisa com 20 reais sem conversa, uma vez, e pausa com 40', async () => {
  const c = await cenario({ 1: [[1, 12], [0, 7.9]] });
  assert.deepEqual(await c.rodar(), []);
  c.m.gastos[1] = [[1, 20], [0, 1]];
  let l = await c.rodar();
  assert.deepEqual(tipos(l), ['sem_resultado']);
  assert.match(l[0].texto, /\*Campanha 1\* já gastou R\$ 21,00 .*nenhuma conversa.*R\$ 40,00 assim, eu pauso/);
  assert.equal((await c.rodar()).length, 1);
  assert.equal(c.m.posts.length, 0);
  c.m.gastos[1] = [[1, 20], [0, 20.5]];
  l = await c.rodar();
  assert.deepEqual(c.m.posts, [{ id: '1', corpo: { status: 'PAUSED' } }]);
  assert.deepEqual(tipos(l), ['sem_resultado', 'pausou']);
  assert.match(l[1].texto, /Pausei .*R\$ 40,50 .*limite é R\$ 40,00/);
  assert.equal(l[1].situacao, 'pronto');
  assert.equal((await c.rodar()).length, 2);
  const a = await c.env.DB.prepare(`SELECT ator, resultado FROM hub_audit WHERE acao = 'anuncio_pausar'`).first();
  assert.deepEqual({ ...a }, { ator: 'manitinha', resultado: 'ok' });
});

test('conversa zera a conta, venha da Meta ou do WhatsApp; anúncio não identificado impede a pausa', async () => {
  const c = await cenario({ 1: [[3, 30], [2, 30, 2], [1, 19]] });
  assert.deepEqual(await c.rodar(), []);
  c.m.gastos[1] = [[2, 30], [1, 30]];
  await c.env.DB.prepare(`INSERT INTO hub_ad_whatsapp (company_id, dia, ad_id, chegaram) VALUES (?, ?, '111', 1)`).bind(c.interna, dia(1)).run();
  assert.deepEqual(await c.rodar(), []);
  await c.env.DB.prepare(`UPDATE hub_ad_whatsapp SET ad_id = ''`).run();
  const l = await c.rodar();
  assert.equal(c.m.posts.length, 0);
  assert.match(l[0].texto, /não consegui identificar/);
});

test('campanha de site nunca é pausada, e a conta religada recomeça do zero', async () => {
  const site = await cenario({ 1: [[1, 90, 0, 0]] }, { destino: 'WEBSITE' });
  assert.match((await site.rodar())[0].texto, /ninguém tocou no link.*não pauso sozinha/);
  assert.equal(site.m.posts.length, 0);

  const c = await cenario({ 1: [[1, 25], [0, 20]] });
  await c.rodar();
  Object.assign(c.m.campanhas[1], { status: 'ACTIVE', effective_status: 'ACTIVE' });
  c.m.gastos[1] = [[1, 25], [0, 38]];
  assert.deepEqual(tipos(await c.rodar()), ['pausou']);
  c.m.gastos[1] = [[1, 25], [0, 61]];
  assert.deepEqual(tipos(await c.rodar()), ['pausou', 'pausou']);
  assert.equal(c.m.posts.length, 2);
  assert.deepEqual(gastoSemResultado([{ dia: '2027-01-01', gasto: 500, conversas: 0 }], 'conversas', { dia: '2027-01-02', gasto: 0 }), { desde: '', gasto: 0 });
});

test('compara campanhas só com volume, avisa reprovado e custo subindo', async () => {
  const c = await cenario({ 1: [[1, 20, 5]], 2: [[1, 20, 2]] });
  assert.deepEqual(await c.rodar(), []);
  c.m.gastos = { 1: [[1, 20, 5]], 2: [[1, 30, 3]] };
  const l = await c.rodar();
  assert.deepEqual(tipos(l), ['melhor']);
  assert.match(l[0].texto, /\*Campanha 1\* está rendendo mais que a \*Campanha 2\*.*R\$ 4,00.*R\$ 10,00/);
  assert.equal((await c.rodar()).length, 1);

  const r = await cenario({ 1: [[6, 12, 4], [1, 24, 4]] }, { situacaoDoAnuncio: 'DISAPPROVED' });
  const a = await r.rodar();
  assert.deepEqual(tipos(a), ['reprovado', 'custo']);
  assert.match(a[1].texto, /estava R\$ 3,00 .*foi para R\$ 6,00/);
});

test('Meta recusou a pausa: conta a verdade uma vez e segue tentando; Meta fora do ar: não decide nada', async () => {
  const c = await cenario({ 1: [[1, 45]] });
  c.m.recusar = true;
  let l = await c.rodar();
  assert.deepEqual(tipos(l), ['falhou']); assert.match(l[0].texto, /não consegui pausar/);
  assert.equal((await c.rodar()).length, 1); assert.equal(c.m.posts.length, 2);
  c.m.recusar = false;
  assert.deepEqual(tipos(await c.rodar()), ['falhou', 'pausou']);

  const d = await cenario({ 1: [[1, 5]] });
  await d.rodar();
  d.m.gastos[1] = [[1, 90]]; d.m.fora = true;
  await d.env.DB.prepare(`UPDATE hub_ad_accounts SET sincronizado_em = datetime('now', '-3 hours')`).run();
  l = await d.rodar();
  assert.deepEqual(tipos(l), ['cega']); assert.equal(d.m.posts.length, 0);
});

test('pausa interrompida no meio é conferida na Meta; desligado não olha; conta de cliente fica de fora', async () => {
  const c = await cenario({ 1: [[1, 1]], 2: [[1, 1]] });
  await c.rodar();
  for (const n of ['1', '2']) await c.env.DB.prepare(`INSERT INTO hub_ad_avisos (account_id, campanha_id, tipo, chave, texto, situacao, criado_em) VALUES (?, ?, 'pausou', ?, 't', 'fazendo', datetime('now', '-9 minutes'))`).bind(c.conta, n, `pausa:${n}`).run();
  c.m.campanhas[1].status = 'PAUSED';
  assert.deepEqual((await c.rodar()).map(a => a.situacao), ['pronto']);

  const cliente = await criarEmpresa(c.env, 'Cliente', 'cliente-x');
  await ligarConta(c.env, cliente, '777'); // o simulador recusa qualquer conta que não seja a 900
  await c.rodar();
  assert.equal((await c.env.DB.prepare('SELECT count(*) n FROM hub_ad_vigia').first()).n, 1);

  await c.env.DB.prepare('UPDATE hub_ad_vigia SET ligada = 0').run();
  c.m.gastos[2] = [[1, 99]];
  assert.equal((await c.rodar()).length, 1);
});

test('pelo WhatsApp: vê, pausa, ativa, muda o orçamento e os limites', async () => {
  const c = await cenario({ 1: [[1, 20, 4], [0, 5, 1]] });
  await c.rodar();
  const env = Object.assign(c.env, { HUB_URL: 'https://hub.teste' }), antes = globalThis.fetch;
  globalThis.fetch = async (url, op) => { assert.equal(url, 'https://hub.teste/api/interno/pedido'); await executarPedido(c.env, JSON.parse(op.body).id); return new Response('{}'); };
  try {
    const v = JSON.parse(await verAnuncios(env, {}));
    assert.equal(v.total.gasto, 'R$ 25,00'); assert.equal(v.campanhas[0].custo_por_conversa, 'R$ 5,00'); assert.equal(v.campanhas[0].orcamento, 'R$ 20,00 por dia');
    assert.match(v.monitoramento, /R\$ 20,00.*R\$ 40,00/);
    assert.ok(!JSON.stringify(v).includes('chave-de-mentira'));

    await mudarAnuncio(env, (await prepararPausaDeAnuncio(env, { campanha_id: '1' })).payload);
    assert.equal(c.m.campanhas[1].status, 'PAUSED');
    await assert.rejects(prepararPausaDeAnuncio(env, { campanha_id: '1' }), /já está em pausa/);
    const ligar = await prepararMudancaDeAnuncio(env, { campanha_id: '1', mudanca: 'ativar' });
    assert.match(ligar.preview, /R\$ 20,00 por dia/);
    assert.match(await mudarAnuncio(env, ligar.payload), /ligado/);

    const o = await prepararMudancaDeAnuncio(env, { campanha_id: '1', mudanca: 'orcamento', valor: 60 });
    assert.match(o.preview, /Hoje: R\$ 20,00 por dia\nVai para: R\$ 60,00 por dia\nAtenção: é 3 vezes/);
    // Mudou na Meta entre a prévia e o "sim": não grava por cima.
    c.m.campanhas[1].daily_budget = '2500';
    await assert.rejects(mudarAnuncio(env, o.payload), /mudou na Meta/);
    assert.match(await mudarAnuncio(env, (await prepararMudancaDeAnuncio(env, { campanha_id: '1', mudanca: 'orcamento', valor: 30 })).payload), /R\$ 30,00 por dia/);

    await assert.rejects(prepararMudancaDeAnuncio(env, { campanha_id: '999', mudanca: 'ativar' }), /Não achei/);
    await assert.rejects(prepararLimites(env, { avisar_com: 50 }), /antes da pausa/);
    await mudarLimites(env, (await prepararLimites(env, { avisar_com: 30, pausar_com: 60 })).payload);
    assert.match(JSON.parse(await verAnuncios(env, { dias: 1 })).monitoramento, /R\$ 30,00.*R\$ 60,00/);

    await env.DB.prepare(`INSERT INTO mcp_tool_blocked VALUES ('ler.anuncios')`).run();
    await assert.rejects(verAnuncios(env, {}), /desligou/);
  } finally { globalThis.fetch = antes; }
  for (const t of ['pausar', 'mudar', 'limites']) assert.ok(ACOES.some(a => a.tool === `crm.anuncios.${t}`));
});
