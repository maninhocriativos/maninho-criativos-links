// Serve o arquivo de uma mensagem, com autorização por conversa.
//
// Nada aqui é público: a mídia só sai se a sessão tiver acesso à empresa dona
// daquela conversa. Suporta Range, para o player de áudio poder pular no meio
// sem baixar tudo.

import { errorResponse, integer, json } from '../../../../functions/api/_utils.js';
import { ambienteAtual, ehProprietario, empresaInterna, exigirSessao } from '../_hub.js';
import { servirArquivo } from '../_midia.js';

export async function onRequestGet({ request, env, params }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;

    const mensagemId = integer(params.id, { min: 1, max: 1_000_000_000 });
    const linha = await env.DB.prepare(
      `SELECT m.midia_chave, m.midia_mime, m.midia_nome, m.midia_status, c.company_id
         FROM hub_messages m
         JOIN hub_conversations c ON c.id = m.conversation_id
         JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
        WHERE m.id = ? AND ig.ambiente = ?`
    ).bind(mensagemId, ambienteAtual(env)).first();

    // Arquivo da caixa interna: só o proprietário, e só da empresa da
    // Maninho. Mesma resposta para "não existe" e "não é sua".
    const interna = linha && await env.DB.prepare(`SELECT slug FROM hub_companies WHERE id = ?`)
      .bind(linha.company_id).first();
    const podeVer = ehProprietario(env, sessao)
      && interna && String(interna.slug).toLowerCase() === empresaInterna(env);
    if (!linha || !podeVer) {
      return json({ error: 'Arquivo não encontrado' }, 404);
    }
    return await servirArquivo(request, env, linha, mensagemId);
  } catch (erro) { return errorResponse(erro); }
}
