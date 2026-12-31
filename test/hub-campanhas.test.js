// Editar campanhas e interruptores por empresa. A Meta é simulada; nada toca a rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet as tela, onRequestPost as ligar, onRequestPut as ler } from '../hub/functions/api/anuncios.js';
import { onRequestGet as listar, onRequestPut as mudar } from '../hub/functions/api/anuncios/campanhas.js';
import { onRequestGet as empresas, onRequestPatch as interruptor } from '../hub/functions/api/plataforma/empresas.js';
import { onRequestGet as conversasCrm } from '../hub/functions/api/v1/instagram/conversas.js';
import { cifrar } from '../hub/functions/api/_cripto.js';
import { contextoDoToken } from '../hub/functions/api/_instagram.js';
import { ambienteDeTeste, configurarApp, criarEmpresa, criarInstalacao, criarSessao, liberarExterno, pedido, pedidoCrm, vincularUsuario } from './helpers/hub-ambiente.mjs';

const DONO = 'dono@maninho.test', GESTOR = 'gestor@cliente.test';

async function contaLigada(env, companyId, contaId) {
  const { id } = await env.DB.prepare(
    `INSERT INTO hub_authorizations (company_id, app_slug, ambiente, meta_app_id, config_id, client_business_id, token_cifra, token_iv, token_versao_chave, token_aad, token_origem, status)
     VALUES (?, 'anuncios', ?, '1234567890', '', 'x', '', '', 1, '', 'teste_manual', 'autorizado') RETURNING id`).bind(companyId, env.HUB_AMBIENTE).first();
  const c = await cifrar(env, 'chave-de-mentira', contextoDoToken({ id, ambiente: env.HUB_AMBIENTE, meta_app_id: '1234567890', company_id: companyId }));
  await env.DB.prepare('UPDATE hub_authorizations SET token_cifra = ?, token_iv = ?, token_versao_chave = ?, token_aad = ? WHERE id = ?').bind(c.cifra, c.iv, c.versao_chave, c.aad, id).run();
  return (await env.DB.prepare(`INSERT INTO hub_ad_accounts (authorization_id, company_id, ambiente, conta_id, nome, sincronizado_em) VALUES (?, ?, ?, ?, 'Conta', datetime('now')) RETURNING id`).bind(id, companyId, env.HUB_AMBIENTE, contaId).first()).id;
}

/** Uma Meta de mentira com memória: o que se muda, fica. */
function meta(env) {
  const o = {
    c1: { id: '101', name: 'Sites', account_id: '111', status: 'ACTIVE', effective_status: 'ACTIVE', objective: 'X' },
    j1: { id: '201', name: 'Manaus', account_id: '111', status: 'ACTIVE', effective_status: 'ACTIVE', daily_budget: '2000', campaign_id: '101' },
    a1: { id: '301', name: 'Vídeo', account_id: '111', status: 'PAUSED', effective_status: 'PAUSED', adset_id: '201', campaign_id: '101' },
    alheia: { id: '999', name: 'De outro', account_id: '222', status: 'ACTIVE', effective_status: 'ACTIVE' },
  };
  const m = { o, posts: [], cair: false, ignorar: false, recusar: '' };
  env.FETCH = async (url, op = {}) => {
    const u = new URL(url), fim = u.pathname.split('/').pop();
    const responder = (corpo, status = 200) => ({ ok: status < 400, status, headers: new Headers(), async text() { return JSON.stringify(corpo); } });
    const alvo = Object.values(o).find(x => x.id === fim);
    if (op.method === 'POST') {
      const corpo = JSON.parse(op.body);
      m.posts.push({ id: fim, corpo });
      if (m.recusar) return responder({ error: { code: 100, message: m.recusar } }, 400);
      if (!m.ignorar) { Object.assign(alvo, corpo.daily_budget ? { daily_budget: String(corpo.daily_budget) } : { status: corpo.status, effective_status: corpo.status }); }
      if (m.cair) throw new Error('queda');
      return responder({ success: true });
    }
    if (alvo) return responder(alvo);
    return responder({ data: { campaigns: [o.c1], adsets: [o.j1], ads: [o.a1] }[fim] || [] });
  };
  return m;
}

async function cenario({ externo = false } = {}) {
  const env = ambienteDeTeste();
  if (externo) liberarExterno(env);
  const interna = (await env.DB.prepare(`SELECT id FROM hub_companies WHERE slug = 'maninho-criativos'`).first()).id;
  await configurarApp(env);
  const dono = await criarSessao(env, { email: DONO, papelPlataforma: 'plataforma', empresaAtiva: interna });
  return { env, interna, dono, conta: await contaLigada(env, interna, '111'), meta: meta(env) };
}
const pedir = async (rota, env, sessao, metodo = 'GET', corpo, busca = '', extra = {}) => {
  const r = await rota({ request: pedido(`/api/x${busca}`, { metodo, corpo, sessao, ...extra }), env });
  return { status: r.status, dados: await r.json() };
};

test('lista a árvore de agora e muda o que foi confirmado, com registro', async () => {
  const c = await cenario();
  await c.env.DB.prepare('INSERT INTO hub_ad_limites (account_id, dia_centavos, mes_centavos) VALUES (?, 5000, 200000)').bind(c.conta).run();
  const { dados } = await pedir(listar, c.env, c.dono, 'GET', undefined, `?conta=${c.conta}`);
  assert.deepEqual(dados.campanhas[0].conjuntos[0].orcamento, { tipo: 'diario', centavos: 2000 });
  assert.equal(dados.campanhas[0].conjuntos[0].anuncios[0].nome, 'Vídeo');
  assert.ok(!JSON.stringify(dados).includes('chave-de-mentira'));

  const base = { conta_id: c.conta, tipo: 'conjunto', id: '201', acao: 'orcamento', centavos: 3550, antes: { tipo: 'diario', centavos: 2000 } };
  assert.equal((await pedir(mudar, c.env, c.dono, 'PUT', base, '', { comCsrf: false })).status, 403);
  assert.equal((await pedir(mudar, c.env, c.dono, 'PUT', base)).dados.item.orcamento.centavos, 3550);
  assert.deepEqual(c.meta.posts, [{ id: '201', corpo: { daily_budget: 3550 } }]);
  assert.equal((await pedir(mudar, c.env, c.dono, 'PUT', { conta_id: c.conta, tipo: 'campanha', id: '101', acao: 'pausar', antes: { ligada: true } })).dados.item.ligada, false);
  const { results } = await c.env.DB.prepare(`SELECT acao, detalhe FROM hub_audit WHERE acao LIKE 'anuncio_%' ORDER BY id`).all();
  assert.deepEqual(results.map(r => r.detalhe), ['diario 2000 -> diario 3550', 'ativa -> pausada']);
});

test('não mexe se mudou na Meta, se é de outra conta ou se o valor não faz sentido', async () => {
  const c = await cenario();
  const base = { conta_id: c.conta, tipo: 'conjunto', id: '201', acao: 'orcamento', centavos: 3000, antes: { tipo: 'diario', centavos: 1000 } };
  assert.equal((await pedir(mudar, c.env, c.dono, 'PUT', base)).status, 409);
  const certo = { ...base, antes: { tipo: 'diario', centavos: 2000 } };
  for (const ruim of [{ centavos: 50 }, { centavos: '3000' }, { centavos: 10.5 }, { centavos: 99_000_000 }, { tipo: 'anuncio', id: '301' }, { id: '201/../me' }, { tipo: 'constructor' }, { acao: 'apagar' }]) {
    assert.equal((await pedir(mudar, c.env, c.dono, 'PUT', { ...certo, ...ruim })).status, 400, JSON.stringify(ruim));
  }
  assert.equal((await pedir(mudar, c.env, c.dono, 'PUT', { conta_id: c.conta, tipo: 'campanha', id: '999', acao: 'pausar', antes: { ligada: true } })).status, 404);
  assert.equal(c.meta.posts.length, 0);
});

test('quem diz se valeu é a Meta: queda depois de aceitar é sucesso, silêncio não é', async () => {
  const c = await cenario();
  const pausar = { conta_id: c.conta, tipo: 'campanha', id: '101', acao: 'pausar', antes: { ligada: true } };
  c.meta.ignorar = true;
  assert.equal((await pedir(mudar, c.env, c.dono, 'PUT', pausar)).status, 422);
  c.meta.recusar = 'Budget too low';
  const r = await pedir(mudar, c.env, c.dono, 'PUT', pausar);
  assert.equal(r.status, 422);
  assert.match(r.dados.error, /Budget too low/);
  Object.assign(c.meta, { recusar: '', ignorar: false, cair: true });
  assert.equal((await pedir(mudar, c.env, c.dono, 'PUT', pausar)).status, 200);
});

test('interruptores: anúncios nascem desligados, cada um libera só a sua parte, e a trava externa manda', async () => {
  const c = await cenario({ externo: true });
  const cliente = await criarEmpresa(c.env, 'Cliente', 'cliente');
  await vincularUsuario(c.env, { companyId: cliente, email: GESTOR });
  const conta = await contaLigada(c.env, cliente, '111');
  const gestor = await criarSessao(c.env, { email: GESTOR, empresaAtiva: cliente });
  const ligarChave = (recurso, ligado, quem = c.dono) => pedir(interruptor, c.env, quem, 'PATCH', { id: cliente, recurso, ligado });
  const ver = () => pedir(listar, c.env, gestor, 'GET', undefined, `?conta=${conta}`);
  const pausar = { conta_id: conta, tipo: 'campanha', id: '101', acao: 'pausar', antes: { ligada: true } };
  const orcar = { conta_id: conta, tipo: 'conjunto', id: '201', acao: 'orcamento', centavos: 3000, antes: { tipo: 'diario', centavos: 2000 } };

  assert.equal((await ver()).status, 403);
  assert.equal((await pedir(tela, c.env, gestor)).status, 403);
  assert.equal((await ligarChave('anuncios.ver', true, gestor)).status, 403);
  assert.equal((await ligarChave('constructor', true)).status, 400);
  // Pausar sem ver não vale.
  assert.equal((await ligarChave('anuncios.pausar', true)).dados.recursos['anuncios.pausar'], false);
  assert.equal((await pedir(mudar, c.env, gestor, 'PUT', pausar)).status, 403);

  await ligarChave('anuncios.ver', true);
  assert.deepEqual((await ver()).dados.pode, { pausar: true, orcamento: false, conectar: false });
  assert.equal((await pedir(tela, c.env, gestor)).dados.contas.length, 1);
  assert.equal((await pedir(mudar, c.env, gestor, 'PUT', orcar)).status, 403);
  assert.equal((await pedir(mudar, c.env, gestor, 'PUT', pausar)).status, 200);
  assert.equal((await pedir(mudar, c.env, gestor, 'PUT', { ...pausar, conta_id: c.conta })).status, 404); // a conta da Maninho
  assert.equal((await pedir(ligar, c.env, gestor, 'POST', { chave: 'x'.repeat(60) })).status, 403);

  await ligarChave('anuncios.ver', false);
  assert.equal((await pedir(ler, c.env, gestor, 'PUT', { conta_id: conta })).status, 403);
  await ligarChave('anuncios.ver', true);
  c.env.HUB_EXTERNO = '';
  assert.equal((await ver()).status, 403);

  const lista = (await pedir(empresas, c.env, c.dono)).dados;
  assert.equal(lista.empresas.find(e => e.id === cliente).recursos['anuncios.ver'], true);
  assert.equal((await pedir(interruptor, c.env, c.dono, 'PATCH', { id: c.interna, recurso: 'direct.ler', ligado: false })).status, 400);
});

test('o CRM do cliente perde o Direct quando o interruptor desliga', async () => {
  const c = await cenario({ externo: true });
  const cliente = await criarEmpresa(c.env, 'Cliente', 'cliente');
  const { credencial } = await criarInstalacao(c.env, { companyId: cliente });
  const ver = async () => { const r = await conversasCrm({ request: pedidoCrm('/api/v1/instagram/conversas', { credencial }), env: c.env }); return [r.status, (await r.json()).erro?.codigo]; };
  assert.equal((await ver())[0], 200);
  await pedir(interruptor, c.env, c.dono, 'PATCH', { id: cliente, recurso: 'direct.ler', ligado: false });
  assert.deepEqual(await ver(), [403, 'recurso_desligado']);
});
