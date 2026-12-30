// Mensagens de uma conversa e o envio da resposta, no painel do Hub.
//
// A empresa vem da sessão, a conta vem da conversa autorizada e a regra de
// envio mora em _envio.js — a mesma que a API dos CRMs usa, para as duas não
// envelhecerem separadas.

import { errorResponse, integer, json, readJson } from '../../../../../functions/api/_utils.js';
import { ambienteAtual, configMeta, exigirCaixaInterna, exigirCsrf, exigirSessao, registrar } from '../../_hub.js';
import { HttpError } from '../../../../../functions/api/_utils.js';
import { arrobaDeExibicao, fotoDeExibicao, nomeDeExibicao } from '../../_perfis.js';
import { guardaTexto } from '../../_eventos.js';
import { enviarResposta } from '../../_envio.js';
import { JANELA_PADRAO_HORAS, dentroDaJanela } from '../../_meta.js';

/** Carrega a conversa confirmando que ela é da empresa da sessão. */
async function conversaDaEmpresa(env, { companyId, conversaId, ambiente }) {
  const conversa = await env.DB.prepare(
    `SELECT c.id, c.ig_account_id, c.company_id, c.participante_id, c.participante_nome,
            c.participante_username, c.participante_foto, c.foto_chave, c.perfil_atualizado_em, c.perfil_erro,
            c.ultima_entrada_em, ig.username, ig.ig_user_id, ig.status AS conta_status,
            emp.retencao_mensagens
       FROM hub_conversations c
       JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
       JOIN hub_companies emp ON emp.id = c.company_id
      WHERE c.id = ? AND c.company_id = ? AND ig.ambiente = ? AND ig.status <> 'desconectado'`
  ).bind(conversaId, companyId, ambiente).first();
  if (!conversa) throw new HttpError(404, 'Conversa não encontrada nesta empresa');
  return conversa;
}

/**
 * Janela de mensagens para a conversa.
 *
 * Sem `antesDe`, devolve as MAIS RECENTES — é com elas que a tela abre. Com
 * `antesDe`, devolve as anteriores àquele id: é assim que rolar para cima
 * carrega o histórico aos poucos, como num aplicativo de mensagem.
 */
async function mensagensDaConversa(env, conversaId, { antesDe = 0, limite = 40 } = {}) {
  const teto = Math.min(Math.max(Number(limite) || 40, 1), 100);
  const linhas = await env.DB.prepare(
    `SELECT id, direcao, mid, tipo, texto, aviso, status, erro, ocorrido_em,
            midia_tipo, midia_mime, midia_bytes, midia_duracao, midia_status, midia_erro, midia_nome, midia_link
       FROM hub_messages
      WHERE conversation_id = ? AND (? = 0 OR id < ?)
      ORDER BY id DESC
      LIMIT ?`
  ).bind(conversaId, antesDe, antesDe, teto + 1).all();

  const encontradas = linhas.results || [];
  const temMais = encontradas.length > teto;
  // Página que a Meta entregou no lugar do arquivo, de antes de isso ser conferido.
  for (const m of encontradas) {
    if (m.midia_mime === 'text/html') m.midia_status = 'falhou';
    // Story, reel ou publicação: a tela mostra ao vivo (api/midia/previa).
    m.previa = m.midia_mime === 'text/html' || Boolean(m.midia_link);
  }
  // Volta em ordem cronológica, que é como a tela desenha.
  return { mensagens: encontradas.slice(0, teto).reverse(), tem_mais: temMais };
}

export async function onRequestGet({ request, env, params }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    const empresa = await exigirCaixaInterna(env, sessao);
    const ambiente = ambienteAtual(env);
    const conversaId = integer(params.id, { min: 1, max: 100_000_000 });
    const conversa = await conversaDaEmpresa(env, { companyId: empresa.id, conversaId, ambiente });

    const url = new URL(request.url);
    const pagina = await mensagensDaConversa(env, conversa.id, {
      antesDe: Number(url.searchParams.get('antes_de') || 0) || 0,
      limite: Number(url.searchParams.get('limite') || 40),
    });
    // Rolar para trás não marca nada como lido.
    if (!url.searchParams.get('antes_de')) {
      await env.DB.prepare(`UPDATE hub_conversations SET nao_lidas = 0 WHERE id = ?`).bind(conversa.id).run();
    }
    const janela = dentroDaJanela(conversa.ultima_entrada_em);

    return json({
      // A empresa e a conta ficam visíveis ANTES de responder.
      empresa: { id: empresa.id, nome: empresa.nome },
      conta: { username: conversa.username, ig_user_id: conversa.ig_user_id, status: conversa.conta_status },
      participante: nomeDeExibicao(conversa),
      contato: {
        nome: nomeDeExibicao(conversa),
        arroba: arrobaDeExibicao(conversa),
        username: conversa.participante_username || '',
        foto: fotoDeExibicao(conversa),
        identificado: Boolean(conversa.participante_nome || conversa.participante_username),
      },
      canal: 'instagram',
      janela: { permitido: janela.permitido, motivo: janela.motivo || '', horas: JANELA_PADRAO_HORAS },
      // Empresa com CRM próprio: o Hub encaminha e não guarda o texto, então
      // aqui só existe a linha do tempo técnica. A tela avisa em vez de
      // mostrar balões vazios.
      historico_no_crm: !guardaTexto(conversa.retencao_mensagens),
      mensagens: pagina.mensagens,
      tem_mais: pagina.tem_mais,
    });
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPost({ request, env, params }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const empresa = await exigirCaixaInterna(env, sessao);
    const ambiente = ambienteAtual(env);
    const conversaId = integer(params.id, { min: 1, max: 100_000_000 });

    const corpo = await readJson(request, 4_096);
    const conversa = await conversaDaEmpresa(env, { companyId: empresa.id, conversaId, ambiente });
    const config = await configMeta(env);

    try {
      await enviarResposta(env, {
        empresa, conversa, texto: corpo.texto, ambiente, graphVersion: config.graph_version,
      });
    } catch (erro) {
      await registrar(env, { ator: sessao.email, acao: 'responder_direct', companyId: empresa.id, alvo: conversa.username, resultado: 'erro' });
      throw erro;
    }
    await registrar(env, { ator: sessao.email, acao: 'responder_direct', companyId: empresa.id, alvo: conversa.username, resultado: 'ok' });

    return json({ ok: true, ...(await mensagensDaConversa(env, conversa.id)) });
  } catch (erro) { return errorResponse(erro); }
}
