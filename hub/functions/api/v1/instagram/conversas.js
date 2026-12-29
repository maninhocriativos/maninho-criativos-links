// Conversas da empresa autenticada, com cursor e filtro por perfil.
//
// Quem guarda o histórico é o CRM. Esta lista existe para ele reconciliar o que
// tem com o que o Hub conhece — por isso traz a identidade da conversa, a
// janela de resposta e o estado, não o conteúdo.

import { json } from '../../../../../functions/api/_utils.js';
import { ambienteAtual, configMeta } from '../../_hub.js';
import { arrobaDeExibicao, atualizarPerfis, nomeDeExibicao } from '../../_perfis.js';
import { guardaTexto } from '../../_eventos.js';
import { JANELA_PADRAO_HORAS, dentroDaJanela } from '../../_meta.js';
import { empresaDaInstalacao, paginacao, rotaDaInstalacao } from '../_base.js';

export const onRequestGet = rotaDaInstalacao(async (contexto) => {
  const { request, env, instalacao } = contexto;
  const url = new URL(request.url);
  const { depoisDe, limite } = paginacao(url, { padrao: 50, maximo: 200 });
  const perfilFiltro = Number(url.searchParams.get('perfil_id') || 0);
  const ambiente = ambienteAtual(env);

  const linhas = await env.DB.prepare(
    `SELECT c.id, c.participante_id, c.participante_nome, c.participante_username,
            c.participante_foto, c.ultima_mensagem_em, c.ultima_entrada_em, c.nao_lidas,
            ig.id AS conta_id, ig.ig_user_id, ig.username, ig.status AS conta_status
       FROM hub_conversations c
       JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
      WHERE c.company_id = ? AND ig.ambiente = ? AND ig.status <> 'desconectado'
        AND c.id > ? AND (? = 0 OR ig.id = ?)
      ORDER BY c.id
      LIMIT ?`
  ).bind(instalacao.company_id, ambiente, depoisDe, perfilFiltro, perfilFiltro, limite).all();

  const conversas = (linhas.results || []).map(linha => {
    const janela = dentroDaJanela(linha.ultima_entrada_em);
    return {
      id: linha.id,
      canal: 'instagram',
      perfil: { id: linha.conta_id, ig_user_id: linha.ig_user_id, username: linha.username, status: linha.conta_status },
      contato: {
        participante_id: linha.participante_id,
        nome: nomeDeExibicao(linha),
        arroba: arrobaDeExibicao(linha),
        username: linha.participante_username || '',
        foto: linha.participante_foto || '',
      },
      ultima_mensagem_em: linha.ultima_mensagem_em,
      ultima_entrada_em: linha.ultima_entrada_em,
      nao_lidas: linha.nao_lidas,
      pode_responder: janela.permitido,
      motivo_bloqueio: janela.permitido ? '' : janela.motivo,
    };
  });

  const config = await configMeta(env);
  const tarefa = atualizarPerfis(env, {
    companyId: instalacao.company_id, ambiente, graphVersion: config.graph_version, limite: 8,
  });
  if (typeof contexto.waitUntil === 'function') contexto.waitUntil(tarefa); else await tarefa;

  return json({
    empresa: empresaDaInstalacao(instalacao),
    janela_horas: JANELA_PADRAO_HORAS,
    historico_no_hub: guardaTexto(instalacao.retencao_mensagens),
    conversas,
    cursor: conversas.length ? conversas[conversas.length - 1].id : depoisDe,
    tem_mais: conversas.length === limite,
  });
}, { recurso: 'direct.ler' });
