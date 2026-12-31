// Mensagens de uma conversa do Messenger e a resposta. A Página que responde sai da conversa, no servidor.

import { HttpError, errorResponse, json, readJson } from '../../../../../../functions/api/_utils.js';
import { exigirCaixaInterna, exigirCsrf, exigirSessao, registrar } from '../../../_hub.js';
import { conversaDoMessenger, responderMessenger } from '../../../_facebook.js';
import { JANELA_PADRAO_HORAS, dentroDaJanela } from '../../../_meta.js';

async function abrir({ request, env, params }, escreve) {
  const { sessao, negado } = await exigirSessao(request, env);
  if (negado) return { negado };
  if (escreve) await exigirCsrf(request, sessao);
  const empresa = await exigirCaixaInterna(env, sessao), conversa = await conversaDoMessenger(env, params.id);
  if (!conversa || conversa.company_id !== empresa.id) throw new HttpError(404, 'Conversa não encontrada.');
  return { sessao, empresa, conversa };
}

async function pagina(env, id, { antesDe = 0, limite = 40 } = {}) {
  const teto = Math.min(Math.max(Number(limite) || 40, 1), 100);
  const { results } = await env.DB.prepare(
    'SELECT id, direcao, texto, aviso, midia_tipo, midia_nome, midia_mime, midia_bytes, midia_status, ocorrido_em FROM hub_fb_mensagens WHERE conversa_id = ?1 AND (?2 = 0 OR id < ?2) ORDER BY id DESC LIMIT ?3'
  ).bind(id, antesDe, teto + 1).all();
  const linhas = results || [];
  return {
    tem_mais: linhas.length > teto,
    mensagens: linhas.slice(0, teto).reverse().map(m => ({ ...m, tipo: m.midia_tipo || (m.aviso ? 'aviso' : 'texto'), status: m.direcao === 'saida' ? 'enviada' : 'recebida' })),
  };
}

export async function onRequestGet(contexto) {
  try {
    const { negado, conversa } = await abrir(contexto, false);
    if (negado) return negado;
    const { env } = contexto, busca = new URL(contexto.request.url).searchParams, antesDe = Number(busca.get('antes_de')) || 0;
    const lidas = await pagina(env, conversa.id, { antesDe, limite: busca.get('limite') });
    if (!antesDe && conversa.nao_lidas) await env.DB.prepare('UPDATE hub_fb_conversas SET nao_lidas = 0 WHERE id = ?').bind(conversa.id).run();
    const janela = dentroDaJanela(conversa.ultima_entrada_em), nome = conversa.nome || 'Pessoa do Messenger';
    return json({
      canal: 'facebook', conta: { username: conversa.perfil, nome: conversa.pagina }, participante: nome, contato: { nome, username: '', foto: '' },
      janela: { permitido: janela.permitido, motivo: janela.motivo || '', horas: JANELA_PADRAO_HORAS }, ...lidas,
    });
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPost(contexto) {
  try {
    const { negado, sessao, empresa, conversa } = await abrir(contexto, true);
    if (negado) return negado;
    const { env } = contexto, corpo = await readJson(contexto.request, 8_192);
    const anotar = resultado => registrar(env, { ator: sessao.email, acao: 'responder_messenger', companyId: empresa.id, alvo: conversa.perfil, resultado });
    try { await responderMessenger(env, conversa, { texto: corpo.texto }); } catch (erro) { await anotar('erro'); throw erro; }
    await anotar('ok');
    return json({ ok: true, ...(await pagina(env, conversa.id)) });
  } catch (erro) { return errorResponse(erro); }
}
