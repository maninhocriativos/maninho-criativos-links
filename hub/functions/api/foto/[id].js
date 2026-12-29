// Foto de perfil de quem escreveu, da nossa cópia. Mesma regra do resto da caixa: só o proprietário, só a empresa interna.

import { errorResponse, integer, json } from '../../../../functions/api/_utils.js';
import { ambienteAtual, exigirCaixaInterna, exigirSessao } from '../_hub.js';
import { ler } from '../_midia.js';

export async function onRequestGet({ request, env, params }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    const empresa = await exigirCaixaInterna(env, sessao);
    const linha = await env.DB.prepare(
      `SELECT c.foto_chave FROM hub_conversations c JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id WHERE c.id = ? AND c.company_id = ? AND ig.ambiente = ?`
    ).bind(integer(params.id, { min: 1, max: 100_000_000 }), empresa.id, ambienteAtual(env)).first();
    if (!linha?.foto_chave) return json({ error: 'Foto não encontrada' }, 404);
    const foto = await ler(env, linha.foto_chave);
    return new Response(foto.body, { headers: {
      'Content-Type': foto.httpMetadata?.contentType || 'image/jpeg', 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff',
    } });
  } catch (erro) { return errorResponse(erro); }
}
