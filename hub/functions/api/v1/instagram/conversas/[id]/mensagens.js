// Mensagens de uma conversa autorizada, e o envio da resposta pelo CRM.
//
// GET  — linha do tempo técnica. Em empresa com CRM próprio o Hub NÃO guarda o
//        texto: ele chegou pelo evento e o histórico mora no banco do CRM.
// POST — responde por texto, com chave de idempotência. O Hub decide o perfil e
//        o destinatário pela conversa; o CRM não os informa.

import { HttpError, json, readJson } from '../../../../../../../functions/api/_utils.js';
import { ambienteAtual, configMeta } from '../../../../_hub.js';
import { ErroApi, registrarAuditoria } from '../../../../_instalacoes.js';
import { guardaTexto } from '../../../../_eventos.js';
import { enviarResposta } from '../../../../_envio.js';
import { arrobaDeExibicao, nomeDeExibicao } from '../../../../_perfis.js';
import { JANELA_PADRAO_HORAS, dentroDaJanela } from '../../../../_meta.js';
import { empresaDaInstalacao, paginacao, rotaDaInstalacao } from '../../../_base.js';

/** A conversa é resolvida pela EMPRESA da credencial — nunca por id solto. */
async function conversaDaInstalacao(env, { instalacao, conversaId, ambiente }) {
  const conversa = await env.DB.prepare(
    `SELECT c.id, c.ig_account_id, c.company_id, c.participante_id, c.participante_nome,
            c.participante_username, c.participante_foto, c.ultima_entrada_em,
            ig.username, ig.ig_user_id, ig.status AS conta_status, emp.retencao_mensagens
       FROM hub_conversations c
       JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
       JOIN hub_companies emp ON emp.id = c.company_id
      WHERE c.id = ? AND c.company_id = ? AND ig.ambiente = ? AND ig.status <> 'desconectado'`
  ).bind(conversaId, instalacao.company_id, ambiente).first();
  // Mesma resposta para "não existe" e "é de outra empresa": nada vaza.
  if (!conversa) throw new ErroApi('nao_encontrado', 'Conversa não encontrada.', 404);
  return conversa;
}

export const onRequestGet = rotaDaInstalacao(async ({ request, env, params, instalacao }) => {
  const ambiente = ambienteAtual(env);
  const url = new URL(request.url);
  const { depoisDe, limite } = paginacao(url, { padrao: 100, maximo: 200 });
  const conversa = await conversaDaInstalacao(env, { instalacao, conversaId: Number(params.id), ambiente });

  const linhas = await env.DB.prepare(
    `SELECT id, direcao, mid, tipo, texto, aviso, status, ocorrido_em
       FROM hub_messages WHERE conversation_id = ? AND id > ?
      ORDER BY id LIMIT ?`
  ).bind(conversa.id, depoisDe, limite).all();

  const guardaAqui = guardaTexto(conversa.retencao_mensagens);
  const janela = dentroDaJanela(conversa.ultima_entrada_em);

  return json({
    empresa: empresaDaInstalacao(instalacao),
    conversa: {
      id: conversa.id,
      perfil: { id: conversa.ig_account_id, ig_user_id: conversa.ig_user_id, username: conversa.username },
      contato: {
        participante_id: conversa.participante_id,
        nome: nomeDeExibicao(conversa),
        arroba: arrobaDeExibicao(conversa),
        username: conversa.participante_username || '',
        foto: conversa.participante_foto || '',
      },
    },
    janela: { permitido: janela.permitido, motivo: janela.motivo || '', horas: JANELA_PADRAO_HORAS },
    // Quando false, `texto` vem vazio de propósito: o conteúdo foi entregue
    // pelo evento e o histórico é do CRM.
    texto_disponivel: guardaAqui,
    mensagens: (linhas.results || []).map(linha => ({
      id: linha.id,
      direcao: linha.direcao,
      mid: linha.mid,
      tipo: linha.tipo,
      texto: guardaAqui ? linha.texto : '',
      aviso: linha.aviso,
      status: linha.status,
      ocorrido_em: linha.ocorrido_em,
    })),
    cursor: linhas.results?.length ? linhas.results[linhas.results.length - 1].id : depoisDe,
    tem_mais: (linhas.results || []).length === limite,
  });
}, { recurso: 'direct.ler' });

export const onRequestPost = rotaDaInstalacao(async ({ request, env, params, instalacao }) => {
  const ambiente = ambienteAtual(env);
  const corpo = await readJson(request, 4_096).catch(() => ({}));
  const conversa = await conversaDaInstalacao(env, { instalacao, conversaId: Number(params.id), ambiente });

  // Idempotência: a mesma chave nunca manda duas vezes, mesmo se o CRM repetir
  // a requisição depois de um tempo limite de rede.
  const chave = String(request.headers.get('Idempotency-Key') || corpo.idempotency_key || '').trim().slice(0, 120);
  if (chave) {
    const jaFeito = await env.DB.prepare(
      `SELECT message_id, conversa_id FROM hub_envios_idempotentes WHERE installation_id = ? AND chave = ?`
    ).bind(instalacao.id, chave).first();
    if (jaFeito) {
      const linha = jaFeito.message_id
        ? await env.DB.prepare(`SELECT id, mid, status, ocorrido_em FROM hub_messages WHERE id = ?`).bind(jaFeito.message_id).first()
        : null;
      return json({ ok: true, repetida: true, mensagem: linha || null });
    }
  }

  const config = await configMeta(env);
  let enviada;
  try {
    enviada = await enviarResposta(env, {
      empresa: { id: instalacao.company_id, nome: instalacao.empresa_nome },
      conversa, texto: corpo.texto, ambiente,
      graphVersion: config.graph_version, instalacaoId: instalacao.id,
    });
  } catch (erro) {
    await registrarAuditoria(env, {
      ator: `crm:${instalacao.nome}`, acao: 'responder_direct',
      instalacao: instalacao.id, companyId: instalacao.company_id, resultado: 'erro',
    });
    if (erro instanceof HttpError && !(erro instanceof ErroApi)) {
      throw new ErroApi(erro.status === 409 ? 'fora_da_janela' : 'envio_recusado', erro.message, erro.status);
    }
    throw erro;
  }

  if (chave) {
    await env.DB.prepare(
      `INSERT OR IGNORE INTO hub_envios_idempotentes (installation_id, chave, message_id, conversa_id)
       VALUES (?, ?, ?, ?)`
    ).bind(instalacao.id, chave, enviada.id, conversa.id).run();
  }
  await registrarAuditoria(env, {
    ator: `crm:${instalacao.nome}`, acao: 'responder_direct',
    instalacao: instalacao.id, companyId: instalacao.company_id,
  });

  return json({ ok: true, repetida: false, mensagem: enviada });
}, { recurso: 'direct.responder', escopo: 'envio', limite: 120, janela: 60 });
