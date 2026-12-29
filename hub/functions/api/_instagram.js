// Acesso ao Instagram Direct no banco: autorizações, contas e token.
//
// Regra que vale para TODA operação: a empresa vem da sessão, a conta vem da
// conversa autorizada, e só então o token daquela autorização é decifrado em
// memória. Nunca o último token salvo, nunca um token global, nunca um token
// vindo do navegador.

import { HttpError } from '../../../functions/api/_utils.js';
import { decifrar } from './_cripto.js';

export const ROTULOS = {
  aguardando_configuracao: 'Aguardando configuração',
  autorizado: 'Autorizado',
  webhook_pendente: 'Webhook pendente',
  pronto_para_teste: 'Pronto para teste',
  ativo: 'Ativo',
  reconexao_necessaria: 'Reconexão necessária',
  desconectado: 'Desconectado',
};

// Do pior para o melhor: o card da empresa mostra o estado mais atrasado.
const ORDEM = [
  'reconexao_necessaria', 'aguardando_configuracao', 'webhook_pendente',
  'autorizado', 'pronto_para_teste', 'ativo',
];

export function situacaoDoConjunto(contas) {
  if (!contas.length) return 'aguardando_configuracao';
  let pior = 'ativo';
  for (const conta of contas) {
    if (conta.status === 'desconectado') continue;
    if (ORDEM.indexOf(conta.status) < ORDEM.indexOf(pior)) pior = conta.status;
  }
  return pior;
}

/** Contexto autenticado do token: amarra a cifra ao registro, app e empresa. */
export function contextoDoToken(autorizacao) {
  return {
    escopo: 'authorization_token',
    ambiente: autorizacao.ambiente,
    registro: `autorizacao:${autorizacao.id}`,
    app: autorizacao.meta_app_id,
    empresa: autorizacao.company_id,
  };
}

export async function autorizacoesDaEmpresa(env, companyId, ambiente) {
  const linhas = await env.DB.prepare(
    `SELECT id, company_id, app_slug, ambiente, meta_app_id, config_id, client_business_id,
            token_origem, token_expira_em, status, validado_em, criado_em, criado_por,
            perfis_oferecidos
       FROM hub_authorizations
      WHERE company_id = ? AND app_slug = 'instagram-direct' AND ambiente = ?
      ORDER BY criado_em DESC`
  ).bind(companyId, ambiente).all();
  return linhas.results || [];
}

export async function contasDaEmpresa(env, companyId, ambiente) {
  const linhas = await env.DB.prepare(
    `SELECT c.id, c.authorization_id, c.company_id, c.ig_user_id, c.username, c.meta_app_id,
            c.ambiente, c.status, c.assinado_em, c.ultima_atividade_em, c.ultimo_erro,
            a.client_business_id, a.status AS status_autorizacao
       FROM hub_ig_accounts c
       JOIN hub_authorizations a ON a.id = c.authorization_id
      WHERE c.company_id = ? AND c.ambiente = ? AND c.status <> 'desconectado'
      ORDER BY c.username, c.ig_user_id`
  ).bind(companyId, ambiente).all();
  return linhas.results || [];
}

/**
 * Carrega a conta confirmando que ela pertence à empresa da sessão.
 * Trocar o ID da conta ou da conversa na requisição não leva a lugar nenhum.
 */
export async function contaAutorizada(env, { companyId, contaId, ambiente }) {
  const conta = await env.DB.prepare(
    `SELECT c.id, c.authorization_id, c.company_id, c.ig_user_id, c.username, c.meta_app_id,
            c.ambiente, c.status, c.assinado_em,
            a.id AS autorizacao_id, a.ambiente AS autorizacao_ambiente, a.meta_app_id AS autorizacao_app,
            a.company_id AS autorizacao_empresa, a.config_id, a.client_business_id,
            a.token_cifra, a.token_iv, a.token_versao_chave, a.token_aad, a.status AS status_autorizacao
       FROM hub_ig_accounts c
       JOIN hub_authorizations a ON a.id = c.authorization_id
      WHERE c.id = ? AND c.company_id = ? AND c.ambiente = ?`
  ).bind(contaId, companyId, ambiente).first();
  if (!conta) throw new HttpError(404, 'Conta do Instagram não encontrada nesta empresa');
  if (conta.autorizacao_empresa !== companyId) throw new HttpError(403, 'Conta fora do seu acesso');
  return conta;
}

/** Decifra o token da autorização daquela conta. Só em memória, só aqui. */
export async function tokenDaConta(env, conta) {
  if (conta.status_autorizacao === 'revogado' || conta.status === 'reconexao_necessaria') {
    throw new HttpError(409, 'A autorização desta conta precisa ser refeita antes de qualquer operação.');
  }
  return decifrar(env, {
    cifra: conta.token_cifra,
    iv: conta.token_iv,
    versao_chave: conta.token_versao_chave,
    aad: conta.token_aad,
  }, contextoDoToken({
    id: conta.autorizacao_id,
    ambiente: conta.autorizacao_ambiente,
    meta_app_id: conta.autorizacao_app,
    company_id: conta.autorizacao_empresa,
  }));
}

/** Revogação: para as tentativas automáticas e pede reconexão. */
export async function marcarReconexao(env, { autorizacaoId, motivo = '' }) {
  await env.DB.batch([
    env.DB.prepare(`UPDATE hub_authorizations SET status = 'reconexao_necessaria' WHERE id = ?`).bind(autorizacaoId),
    env.DB.prepare(
      `UPDATE hub_ig_accounts SET status = 'reconexao_necessaria', ultimo_erro = ?
        WHERE authorization_id = ? AND status <> 'desconectado'`
    ).bind(String(motivo).slice(0, 200), autorizacaoId),
  ]);
}
