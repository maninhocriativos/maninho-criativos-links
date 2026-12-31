// Arquivo de uma mensagem do Messenger. Só o proprietário, só na empresa interna.

import { errorResponse, integer, json } from '../../../../../functions/api/_utils.js';
import { ambienteAtual, exigirCaixaInterna, exigirSessao } from '../../_hub.js';
import { servirArquivo } from '../../_midia.js';

export async function onRequestGet({ request, env, params }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    const empresa = await exigirCaixaInterna(env, sessao), id = integer(params.id, { min: 1, max: 1_000_000_000 });
    const m = await env.DB.prepare(
      `SELECT m.midia_chave, m.midia_mime, m.midia_nome, m.midia_status FROM hub_fb_mensagens m JOIN hub_fb_conversas c ON c.id = m.conversa_id JOIN hub_fb_paginas p ON p.id = c.pagina_ref
        WHERE m.id = ? AND p.ambiente = ? AND p.company_id = ?`
    ).bind(id, ambienteAtual(env), empresa.id).first();
    if (!m) return json({ error: 'Arquivo não encontrado' }, 404);
    return await servirArquivo(request, env, m, id);
  } catch (erro) { return errorResponse(erro); }
}
