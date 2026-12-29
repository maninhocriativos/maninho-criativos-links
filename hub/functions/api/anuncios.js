// Tela de Anúncios da empresa interna: números (GET), escolher contas (POST), ler de novo (PUT), desligar (DELETE).

import { HttpError, errorResponse, integer, json, readJson } from '../../../functions/api/_utils.js';
import { contaPeloNumero, contasLigadas, painelDeAnuncios, precisaLer, sincronizar } from './_anuncios.js';
import { ambienteAtual, configMeta, exigirCaixaInterna, exigirCsrf, exigirSessao, registrar } from './_hub.js';

const PERIODOS = [7, 30, 90];

async function entrar(contexto, escreve) {
  const { sessao, negado } = await exigirSessao(contexto.request, contexto.env);
  if (negado) return { negado };
  if (escreve) await exigirCsrf(contexto.request, sessao);
  return { sessao, empresa: await exigirCaixaInterna(contexto.env, sessao), ambiente: ambienteAtual(contexto.env) };
}

const daTela = c => ({ id: c.id, nome: c.nome || `Conta ${c.conta_id}`, conta_id: c.conta_id, moeda: c.moeda, atualizado_em: c.sincronizado_em, lendo: Boolean(c.lendo), erro: c.ultimo_erro, reconectar: c.autorizacao !== 'autorizado' });

/** Contas que a Meta ofereceu e ainda esperam o dono dizer se são desta empresa. */
async function oferecidas(env, companyId, ambiente, ligadas) {
  const { results } = await env.DB.prepare(
    `SELECT id, perfis_oferecidos FROM hub_authorizations WHERE company_id = ? AND app_slug = 'anuncios' AND ambiente = ? AND status = 'autorizado'`
  ).bind(companyId, ambiente).all();
  const ja = new Set(ligadas.map(c => c.conta_id));
  return (results || []).flatMap(a => JSON.parse(a.perfis_oferecidos || '[]').filter(c => !ja.has(c.id)).map(c => ({ ...c, autorizacao_id: a.id })));
}

export async function onRequestGet(contexto) {
  try {
    const { env } = contexto;
    const { negado, empresa, ambiente } = await entrar(contexto);
    if (negado) return negado;
    const autorizado = await env.DB.prepare(`SELECT 1 FROM hub_authorizations WHERE company_id = ? AND app_slug = 'anuncios' AND ambiente = ? AND status = 'autorizado' AND token_cifra <> '' LIMIT 1`).bind(empresa.id, ambiente).first();
    const busca = new URL(contexto.request.url).searchParams;
    const dias = PERIODOS.includes(Number(busca.get('dias'))) ? Number(busca.get('dias')) : 30;
    const contas = await contasLigadas(env, empresa.id, ambiente);
    const conta = contas.find(c => c.id === Number(busca.get('conta'))) || contas[0] || null;
    const config = await configMeta(env);
    const vaiLer = Boolean(conta && conta.autorizacao === 'autorizado' && precisaLer(conta));
    if (vaiLer) {
      const tarefa = sincronizar(env, { conta, companyId: empresa.id, graphVersion: config.graph_version }).catch(() => {});
      if (typeof contexto.waitUntil === 'function') contexto.waitUntil(tarefa); else await tarefa;
    }
    return json({
      pronto: Boolean(config.config_id_anuncios), autorizado: Boolean(autorizado), contas: contas.map(daTela), conta_id: conta?.id ?? null, lendo: vaiLer || Boolean(conta?.lendo),
      escolher: await oferecidas(env, empresa.id, ambiente, contas),
      ...(await painelDeAnuncios(env, { conta, companyId: empresa.id, ambiente, dias })),
    });
  } catch (erro) { return errorResponse(erro); }
}

/** Liga só as contas marcadas entre as que a Meta ofereceu, ou uma pelo número, se a Meta confirmar o acesso a ela. */
export async function onRequestPost(contexto) {
  try {
    const { env, request } = contexto;
    const { negado, sessao, empresa, ambiente } = await entrar(contexto, true);
    if (negado) return negado;
    const corpo = await readJson(request, 8_192);
    const pedidas = new Set((Array.isArray(corpo.contas) ? corpo.contas : []).slice(0, 50).map(String));
    const numero = String(corpo.numero || '').trim().replace(/^act_/i, '');
    if (numero && !/^\d{5,20}$/.test(numero)) throw new HttpError(400, 'O número da conta de anúncios tem só algarismos.');
    const lista = numero
      ? [await contaPeloNumero(env, { id: numero, companyId: empresa.id, ambiente, graphVersion: (await configMeta(env)).graph_version })]
      : (await oferecidas(env, empresa.id, ambiente, [])).filter(c => pedidas.has(c.id));
    if (!lista.length) throw new HttpError(400, 'Marque pelo menos uma conta de anúncios.');
    await env.DB.batch(lista.map(c => env.DB.prepare(
      `INSERT INTO hub_ad_accounts (authorization_id, company_id, ambiente, conta_id, nome, moeda, fuso) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(company_id, ambiente, conta_id) DO UPDATE SET authorization_id = excluded.authorization_id, nome = excluded.nome, moeda = excluded.moeda, fuso = excluded.fuso, status = 'ativa', ultimo_erro = ''`
    ).bind(c.autorizacao_id, empresa.id, ambiente, c.id, c.nome, c.moeda, c.fuso)));
    await registrar(env, { ator: sessao.email, acao: 'ligar_contas_de_anuncio', companyId: empresa.id, alvo: lista.map(c => c.id).join(',') });
    return json({ ligadas: lista.length });
  } catch (erro) { return errorResponse(erro); }
}

async function contaDoPedido(contexto, empresa, ambiente) {
  const id = integer((await readJson(contexto.request, 1_024)).conta_id, { min: 1, max: 100_000_000 });
  const conta = (await contasLigadas(contexto.env, empresa.id, ambiente)).find(c => c.id === id);
  if (!conta) throw new HttpError(404, 'Conta de anúncios não encontrada nesta empresa.');
  return conta;
}

export async function onRequestPut(contexto) {
  try {
    const { env } = contexto;
    const { negado, empresa, ambiente } = await entrar(contexto, true);
    if (negado) return negado;
    const conta = await contaDoPedido(contexto, empresa, ambiente);
    const { graph_version: graphVersion } = await configMeta(env);
    return json({ leu: await sincronizar(env, { conta, companyId: empresa.id, graphVersion }) });
  } catch (erro) { return errorResponse(erro); }
}

/** Desligar apaga os números daquela conta. Sem conta nenhuma ligada, o token também some. */
export async function onRequestDelete(contexto) {
  try {
    const { env } = contexto;
    const { negado, sessao, empresa, ambiente } = await entrar(contexto, true);
    if (negado) return negado;
    const conta = await contaDoPedido(contexto, empresa, ambiente);
    await env.DB.batch([
      ...['hub_ad_dias', 'hub_ad_locais', 'hub_ads'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE account_id = ?`).bind(conta.id)),
      env.DB.prepare(`UPDATE hub_ad_accounts SET status = 'desconectada', sincronizado_em = NULL, ultimo_erro = '' WHERE id = ?`).bind(conta.id),
      env.DB.prepare(
        `UPDATE hub_authorizations SET token_cifra = '', token_iv = '', token_aad = '', perfis_oferecidos = '[]', status = 'revogado'
          WHERE company_id = ? AND ambiente = ? AND app_slug = 'anuncios'
            AND NOT EXISTS (SELECT 1 FROM hub_ad_accounts c WHERE c.authorization_id = hub_authorizations.id AND c.status = 'ativa')`
      ).bind(empresa.id, ambiente),
    ]);
    await registrar(env, { ator: sessao.email, acao: 'desligar_conta_de_anuncio', companyId: empresa.id, alvo: conta.conta_id });
    return json({ ok: true });
  } catch (erro) { return errorResponse(erro); }
}
