// Anúncios no Hub: conexão à parte, leitura da Meta, contas da tela e a origem de cada conversa. Nada toca a rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestDelete as desligar, onRequestGet as tela, onRequestPost as ligar, onRequestPut as ler } from '../hub/functions/api/anuncios.js';
import { CONVERSA_INICIADA, hojeEm, inicioDoDia, nomeDoLocal, somarDias } from '../hub/functions/api/_anuncios.js';
import { onRequestPost as iniciar } from '../hub/functions/api/integracoes/instagram/iniciar.js';
import { onRequestGet as callback } from '../hub/functions/api/integracoes/instagram/callback.js';
import { onRequestPost as webhook } from '../hub/functions/api/webhooks/meta/instagram.js';
import { onRequestGet as conversas } from '../hub/functions/api/conversas.js';
import { ambienteDeTeste, assinar, configurarApp, criarAutorizacao, criarEmpresa, criarSessao, pedido, vincularUsuario } from './helpers/hub-ambiente.mjs';

const DONO = 'dono@maninho.test', HOJE = hojeEm('America/Manaus'), TOKEN = 'token-anuncios-secreto';
const CONTAS = [{ account_id: '111222', name: 'Maninho', currency: 'BRL', timezone_name: 'America/Manaus' }, { account_id: '999888', name: 'Conta de cliente', currency: 'BRL', timezone_name: 'America/Manaus' }];

async function cenario() {
  const env = ambienteDeTeste();
  const empresaId = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  await vincularUsuario(env, { companyId: empresaId, email: DONO });
  await configurarApp(env);
  await env.DB.prepare(`UPDATE hub_meta_app SET config_id_anuncios = '5555555555'`).run();
  return { env, empresaId, sessao: await criarSessao(env, { email: DONO, papelPlataforma: 'plataforma', empresaAtiva: empresaId }) };
}
const chamar = async (rota, { env, sessao }, metodo = 'GET', corpo, busca = '') => {
  const r = await rota({ request: pedido(`/api/anuncios${busca}`, { metodo, corpo, sessao }), env });
  return { status: r.status, dados: await r.json() };
};

const recusa = { status: 403, corpo: { error: { code: 200, message: '(#200) Missing Permissions' } } };
async function conectar(c, contas = [{ teste: u => u.includes('/debug_token'), corpo: { data: {} } }, { teste: u => u.includes('/me/assigned_ad_accounts'), corpo: { data: CONTAS } }]) {
  const r = await iniciar({ request: pedido('/api/integracoes/instagram/iniciar', { metodo: 'POST', corpo: { aplicativo: 'anuncios', retorno: '/anuncios' }, sessao: c.sessao }), env: c.env });
  const url = new URL((await r.json()).url);
  c.env.enfileirar(
    { teste: u => u.includes('/oauth/access_token'), corpo: { access_token: TOKEN } },
    { teste: u => u.includes('/me?'), corpo: { id: 'u', client_business_id: 'portfolio-A' } },
    ...contas,
  );
  const volta = await callback({ request: pedido(`/api/integracoes/instagram/callback?code=x&state=${url.searchParams.get('state')}`, { sessao: c.sessao }), env: c.env });
  return { url, destino: new URL(volta.headers.get('Location')) };
}

const linha = (ad, dia, gasto, conversasIniciadas, extra = {}) => ({ ad_id: ad, ad_name: `Anúncio ${ad}`, adset_id: 's1', adset_name: 'Conjunto', campaign_id: 'c1', campaign_name: 'Campanha A', date_start: dia, spend: gasto, impressions: '1000', clicks: '40', inline_link_clicks: '30', actions: [{ action_type: 'link_click', value: '30' }, ...(conversasIniciadas ? [{ action_type: CONVERSA_INICIADA, value: String(conversasIniciadas) }] : [])], ...extra });
/** Responde como a Meta: cada fatia de 30 dias pede números e lugares. */
function meta(env, linhas, locais = []) {
  const dentro = (u, l) => { const t = JSON.parse(new URL(u).searchParams.get('time_range')); return l.date_start >= t.since && l.date_start <= t.until; };
  env.FETCH = async (url, opcoes = {}) => {
    env.chamadas.push({ url, metodo: opcoes.method || 'GET', headers: opcoes.headers });
    const corpo = url.includes('/ads?') ? { data: [{ id: '1', name: 'Site em 7 dias', effective_status: 'ACTIVE', campaign: { id: 'c1', name: 'Campanha A' }, adset: { id: 's1', name: 'Conjunto' }, creative: { thumbnail_url: 'https://scontent.fbcdn.net/a.jpg' }, preview_shareable_link: 'javascript:alert(1)' }] }
      : { data: (url.includes('publisher_platform') ? locais : linhas).filter(l => dentro(url, l)) };
    return { ok: true, status: 200, headers: new Headers(), async text() { return JSON.stringify(corpo); } };
  };
}

test('conecta com configuração própria, sem mexer no Direct e sem ligar conta sozinha', async () => {
  const c = await cenario();
  await criarAutorizacao(c.env, { companyId: c.empresaId, portfolio: 'portfolio-A', token: 'token-do-direct', contas: [{ id: '178', username: 'perfil' }] });
  const antes = await c.env.DB.prepare(`SELECT * FROM hub_authorizations WHERE app_slug = 'instagram-direct'`).first();
  const { url, destino } = await conectar(c);
  assert.equal(url.searchParams.get('config_id'), '5555555555');
  assert.equal(url.searchParams.get('auth_type'), 'rerequest');
  assert.equal(destino.pathname, '/anuncios');
  assert.equal(destino.searchParams.get('conexao'), 'selecionar');
  assert.deepEqual(await c.env.DB.prepare(`SELECT * FROM hub_authorizations WHERE app_slug = 'instagram-direct'`).first(), antes);
  const { dados } = await chamar(tela, c);
  assert.equal(dados.contas.length, 0);
  assert.deepEqual(dados.escolher.map(x => x.id), ['111222', '999888']);
  assert.ok(!JSON.stringify(dados).includes(TOKEN));
});

test('sem a lista da Meta, a autorização fica guardada e a conta entra pelo número, se a Meta confirmar', async () => {
  const permissoes = target_ids => ({ teste: u => u.includes('/debug_token'), corpo: { data: { scopes: ['ads_read'], granular_scopes: [{ scope: 'ads_read', target_ids }] } } });
  const conta = CONTAS.find(x => x.account_id === '111222');
  const c = await cenario();
  await conectar(c, [permissoes(['111222']), { teste: u => u.includes('/act_111222?'), corpo: conta }]);
  assert.deepEqual((await chamar(tela, c)).dados.escolher.map(x => x.id), ['111222']);

  const d = await cenario();
  const { destino } = await conectar(d, [permissoes(undefined), ...['/me/assigned_ad_accounts', '/me/adaccounts'].map(p => ({ teste: u => u.includes(p), ...recusa }))]);
  assert.equal(destino.searchParams.get('conexao'), 'sem_contas');
  const { detalhe } = await d.env.DB.prepare(`SELECT detalhe FROM hub_audit WHERE acao = 'conectar_anuncios' ORDER BY rowid DESC LIMIT 1`).first();
  assert.match(detalhe, /permissoes: ads_read.*atribuidas: .*Missing Permissions.*usuario: /);
  assert.ok(!detalhe.includes(TOKEN));
  assert.equal((await chamar(tela, d)).dados.autorizado, true);

  assert.equal((await chamar(ligar, d, 'POST', { numero: '1/../me' })).status, 400);
  d.env.enfileirar({ teste: u => u.includes('/act_999888?'), ...recusa });
  assert.equal((await chamar(ligar, d, 'POST', { numero: '999888' })).status, 502);
  assert.equal((await chamar(tela, d)).dados.contas.length, 0);
  d.env.enfileirar({ teste: u => u.includes('/act_111222?'), corpo: conta });
  assert.equal((await chamar(ligar, d, 'POST', { numero: 'act_111222' })).dados.ligadas, 1);
});

test('chave do usuário do sistema: só entra com permissão de anúncios, cifrada e sem voltar para a tela', async () => {
  const CHAVE = 'EAAchaveDeMentira'.padEnd(60, 'x');
  const debug = scopes => ({ teste: u => u.includes('/debug_token'), corpo: { data: { scopes } } });
  const c = await cenario();
  assert.equal((await chamar(ligar, c, 'POST', { chave: 'curta' })).status, 400);
  c.env.enfileirar(debug(['instagram_basic']), ...['/me/assigned_ad_accounts', '/me/adaccounts'].map(p => ({ teste: u => u.includes(p), ...recusa })));
  assert.equal((await chamar(ligar, c, 'POST', { chave: CHAVE })).status, 400);
  for (const [data, motivo] of [[{ is_valid: false, scopes: [], error: { message: 'Session expired' } }, /não vale/], [{ is_valid: true, app_id: '1', scopes: ['ads_read'] }, /outro aplicativo/]]) {
    c.env.enfileirar({ teste: u => u.includes('/debug_token'), corpo: { data } }, ...['/me/assigned_ad_accounts', '/me/adaccounts'].map(p => ({ teste: u => u.includes(p), ...recusa })));
    const r = await chamar(ligar, c, 'POST', { chave: CHAVE });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(r.dados), motivo);
  }
  assert.equal((await chamar(tela, c)).dados.autorizado, false);
  for (let i = 0; i < 2; i += 1) {
    c.env.enfileirar(debug(['ads_read', 'ads_management']), { teste: u => u.includes('/me/assigned_ad_accounts'), corpo: { data: CONTAS } });
    const { facebook, ...resto } = (await chamar(ligar, c, 'POST', { chave: CHAVE })).dados;
    assert.deepEqual(resto, { guardada: true, contas: 2 });
    assert.ok(facebook.erro, 'sem alcançar as Páginas a chave entra do mesmo jeito, e o motivo volta');
  }
  const { dados } = await chamar(tela, c);
  assert.deepEqual(dados.escolher.map(x => x.id), ['111222', '999888']);
  assert.ok(!JSON.stringify([dados, (await c.env.DB.prepare('SELECT * FROM hub_audit').all()).results, (await c.env.DB.prepare('SELECT * FROM hub_authorizations').all()).results]).includes(CHAVE));
});

test('só liga conta que a Meta ofereceu, e só o proprietário entra', async () => {
  const c = await cenario();
  await conectar(c);
  assert.equal((await chamar(ligar, c, 'POST', { contas: ['123456'] })).status, 400);
  assert.equal((await chamar(ligar, c, 'POST', { contas: ['111222', '123456'] })).dados.ligadas, 1);
  const outra = await criarEmpresa(c.env, 'Cliente', 'cliente');
  await vincularUsuario(c.env, { companyId: outra, email: 'x@y.test' });
  const sessao = await criarSessao(c.env, { email: 'x@y.test', empresaAtiva: outra });
  for (const [rota, metodo] of [[tela, 'GET'], [ligar, 'POST'], [ler, 'PUT'], [desligar, 'DELETE']]) assert.equal((await chamar(rota, { env: c.env, sessao }, metodo, metodo === 'GET' ? undefined : { conta_id: 1 })).status, 403);
});

test('soma os dias, acha o melhor anúncio e repetir a leitura não dobra nada', async () => {
  const c = await cenario();
  await conectar(c);
  await chamar(ligar, c, 'POST', { contas: ['111222'] });
  const linhas = [linha('1', HOJE, '30.50', 3), linha('1', somarDias(HOJE, -3), '10', 1), linha('2', HOJE, '80.00', 4), linha('3', HOJE, '1.00', 1), linha('1', somarDias(HOJE, -60), '500', 9)];
  meta(c.env, linhas, [{ ad_id: '1', date_start: HOJE, publisher_platform: 'instagram', platform_position: 'instagram_reels', spend: '5', impressions: '9', inline_link_clicks: '7' }]);
  await chamar(tela, c); // abrir a tela já lê
  await chamar(ler, c, 'PUT', { conta_id: 1 });
  const { dados } = await chamar(tela, c);
  assert.deepEqual(dados.total, { gasto: 12150, impressoes: 4000, cliques: 160, cliques_link: 120, conversas: 9 });
  // O 3 custou menos, mas com uma conversa só seria sorte.
  assert.deepEqual(dados.melhor, { ad_id: '1', nome: 'Site em 7 dias', valor: 1013, por: 'conversas' });
  assert.equal(dados.anuncios.find(a => a.ad_id === '1').link, '');
  assert.equal(dados.anuncios.find(a => a.ad_id === '2').situacao, 'ARCHIVED');
  assert.deepEqual(dados.locais, [{ nome: 'Instagram: Reels', cliques_link: 7, impressoes: 9, gasto: 500 }]);
  assert.equal(dados.dias.length, 30);
  assert.equal(dados.dias.at(-1).gasto, 11150);
  assert.equal((await chamar(tela, c, 'GET', undefined, '?dias=90')).dados.total.conversas, 18);
  assert.ok(c.env.chamadas.filter(x => x.url.includes('act_')).every(x => x.metodo === 'GET' && !x.url.includes(TOKEN)));
});

test('falha da Meta avisa e guarda o que já havia; autorização vencida pede reconexão', async () => {
  const c = await cenario();
  await conectar(c);
  await chamar(ligar, c, 'POST', { contas: ['111222'] });
  meta(c.env, [linha('1', HOJE, '10', 3)]);
  await chamar(ler, c, 'PUT', { conta_id: 1 });
  const responder = (status, code) => { c.env.FETCH = async () => ({ ok: false, status, headers: new Headers(), async text() { return JSON.stringify({ error: { code, message: 'x' } }); } }); };
  responder(400, 17);
  assert.equal((await chamar(ler, c, 'PUT', { conta_id: 1 })).status, 502);
  let { dados } = await chamar(tela, c);
  assert.equal(dados.total.gasto, 1000);
  assert.ok(dados.contas[0].erro);
  assert.equal(dados.contas[0].reconectar, false);
  responder(400, 190);
  assert.equal((await chamar(ler, c, 'PUT', { conta_id: 1 })).status, 409);
  ({ dados } = await chamar(tela, c));
  assert.equal(dados.contas[0].reconectar, true);
});

test('desligar apaga os números e o token, e o Direct continua', async () => {
  const c = await cenario();
  await criarAutorizacao(c.env, { companyId: c.empresaId, portfolio: 'portfolio-A', token: 'token-do-direct' });
  await conectar(c);
  await chamar(ligar, c, 'POST', { contas: ['111222'] });
  meta(c.env, [linha('1', HOJE, '10', 3)]);
  await chamar(ler, c, 'PUT', { conta_id: 1 });
  assert.equal((await chamar(desligar, c, 'DELETE', { conta_id: 1 })).status, 200);
  assert.equal(await c.env.DB.prepare('SELECT COUNT(*) n FROM hub_ad_dias').first('n'), 0);
  assert.equal(await c.env.DB.prepare(`SELECT token_cifra t FROM hub_authorizations WHERE app_slug = 'anuncios'`).first('t'), '');
  assert.notEqual(await c.env.DB.prepare(`SELECT token_cifra t FROM hub_authorizations WHERE app_slug = 'instagram-direct'`).first('t'), '');
});

test('Direct guarda o anúncio de origem, nos dois formatos, e diz até onde a conversa foi', async () => {
  const c = await cenario();
  await criarAutorizacao(c.env, { companyId: c.empresaId, portfolio: 'p', token: 't', contas: [{ id: '178', username: 'perfil' }] });
  const { appSecret } = { appSecret: 'segredo-de-teste-abcdef' };
  const agora = Date.now(), referral = { ad_id: '1', source: 'ADS', type: 'OPEN_THREAD', ads_context_data: { ad_title: 'Site em 7 dias' } };
  const evento = (de, mid, extra = {}, fora = {}, atraso = 0) => ({ sender: { id: de }, recipient: { id: '178' }, timestamp: agora - 60_000 + atraso, message: { mid, text: 'oi', ...extra }, ...fora });
  const corpo = JSON.stringify({ object: 'instagram', entry: [{ id: '178', messaging: [
    evento('A', 'm1', { referral }), evento('B', 'm2', {}, { referral }), evento('C', 'm3'), evento('D', 'm4', { referral: { source: 'SHORTLINK', ref: 'x' } }),
    { sender: { id: '178' }, recipient: { id: 'A' }, timestamp: agora - 30_000, message: { mid: 'e1', text: 'olá', is_echo: true, referral } },
    evento('A', 'm5', {}, {}, 50_000),
  ] }] });
  c.env.FETCH = async () => ({ ok: false, status: 400, headers: new Headers(), async text() { return '{}'; } });
  const assinatura = await assinar(appSecret, corpo);
  const mandar = () => webhook({ request: new Request('https://hub.teste/api/webhooks/meta/instagram', { method: 'POST', headers: { 'X-Hub-Signature-256': assinatura }, body: corpo }), env: c.env });
  assert.equal((await mandar()).status, 200);
  await mandar();
  const { dados } = await chamar(tela, c);
  assert.deepEqual([dados.direct.chegaram, dados.direct.respondidas, dados.direct.continuaram], [2, 1, 1]);
  assert.equal(dados.direct.conversas[0].anuncio, 'Site em 7 dias');
  const lista = await (await conversas({ request: pedido('/api/conversas', { sessao: c.sessao }), env: c.env })).json();
  assert.deepEqual(lista.conversas.map(x => x.anuncio).sort(), ['', '', 'Site em 7 dias', 'Site em 7 dias']);
});

test('o dia começa no fuso da conta, e o lugar vira nome de gente', () => {
  assert.equal(inicioDoDia('2027-01-10', 'America/Manaus'), '2027-01-10 04:00:00');
  assert.equal(inicioDoDia('2027-01-10', 'America/Sao_Paulo'), '2027-01-10 03:00:00');
  assert.equal(nomeDoLocal('facebook', 'feed'), 'Facebook: Feed');
  assert.equal(nomeDoLocal('novo', 'lugar_novo'), 'novo: lugar novo');
});
