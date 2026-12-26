// Fila de eventos por instalação.
//
// O Hub recebe da Meta, descobre de quem é a conta que recebeu e ENCAMINHA.
// Quem guarda o histórico é o CRM de cada cliente; aqui o evento fica só o
// tempo de o CRM buscá-lo — inclusive depois de uma queda, porque o consumo é
// por cursor e não por entrega única.

import { ambienteAtual } from './_hub.js';

export const LIMITE_PADRAO = 100;
export const LIMITE_MAXIMO = 500;

/**
 * Publica um evento para todas as instalações ativas daquela empresa.
 * Nunca lança: o webhook não pode falhar por causa da fila.
 */
export async function publicarEvento(env, { companyId, tipo, conversaId = null, contaId = null, dados = {} }) {
  try {
    const instalacoes = await env.DB.prepare(
      `SELECT id FROM hub_installations
        WHERE company_id = ? AND ambiente = ? AND status = 'ativa'`
    ).bind(companyId, ambienteAtual(env)).all();

    const alvos = instalacoes.results || [];
    if (!alvos.length) return 0;

    const corpo = JSON.stringify(dados ?? {});
    for (const instalacao of alvos) {
      await env.DB.prepare(
        `INSERT INTO hub_events (installation_id, company_id, tipo, conversa_id, conta_id, dados)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(instalacao.id, companyId, tipo, conversaId, contaId, corpo).run();
    }
    return alvos.length;
  } catch (erro) {
    console.error(JSON.stringify({ level: 'error', scope: 'hub:eventos', tipo, message: erro?.message }));
    return 0;
  }
}

/** Lê a fila a partir de um cursor. O cursor é o id do último evento visto. */
export async function lerEventos(env, { instalacao, depoisDe = 0, limite = LIMITE_PADRAO }) {
  const teto = Math.min(Math.max(Number(limite) || LIMITE_PADRAO, 1), LIMITE_MAXIMO);
  const linhas = await env.DB.prepare(
    `SELECT id, tipo, conversa_id, conta_id, dados, criado_em
       FROM hub_events
      WHERE installation_id = ? AND id > ?
      ORDER BY id
      LIMIT ?`
  ).bind(instalacao.id, Number(depoisDe) || 0, teto).all();

  const eventos = (linhas.results || []).map(linha => {
    let dados = {};
    try { dados = JSON.parse(linha.dados || '{}'); } catch { dados = {}; }
    return {
      id: linha.id,
      tipo: linha.tipo,
      conversa_id: linha.conversa_id,
      conta_id: linha.conta_id,
      ocorrido_em: linha.criado_em,
      dados,
    };
  });

  return {
    eventos,
    cursor: eventos.length ? eventos[eventos.length - 1].id : Number(depoisDe) || 0,
    tem_mais: eventos.length === teto,
  };
}

/**
 * Poda o que já passou da janela de recuperação da instalação.
 * Roda junto da leitura: sem cron, sem trabalho extra.
 */
export async function podarEventos(env, instalacao) {
  const dias = Math.min(Math.max(Number(instalacao.retencao_eventos_dias) || 7, 1), 90);
  try {
    await env.DB.prepare(
      `DELETE FROM hub_events WHERE installation_id = ? AND criado_em < datetime('now', ?)`
    ).bind(instalacao.id, `-${dias} days`).run();
  } catch (erro) {
    console.error(JSON.stringify({ level: 'error', scope: 'hub:eventos-poda', message: erro?.message }));
  }
}

/**
 * A empresa guarda o texto no Hub, ou o Hub só encaminha?
 *
 * 'encaminhar' é o caso de quem tem CRM próprio: o conteúdo vai no evento e
 * no banco do Hub fica apenas o hash, que basta para barrar duplicata e
 * reconciliar o eco.
 */
export function guardaTexto(retencao) {
  return retencao !== 'encaminhar';
}

export async function hashDoTexto(texto) {
  const dados = new TextEncoder().encode(String(texto ?? ''));
  const digest = await crypto.subtle.digest('SHA-256', dados);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
