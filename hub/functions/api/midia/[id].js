// Serve o arquivo de uma mensagem, com autorização por conversa.
//
// Nada aqui é público: a mídia só sai se a sessão tiver acesso à empresa dona
// daquela conversa. Suporta Range, para o player de áudio poder pular no meio
// sem baixar tudo.

import { errorResponse, integer, json } from '../../../../functions/api/_utils.js';
import { ambienteAtual, ehProprietario, empresaInterna, exigirSessao } from '../_hub.js';
import { ABRE_NA_TELA, extensaoPorMime, ler } from '../_midia.js';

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
    if (linha.midia_status !== 'guardada' || !linha.midia_chave) {
      return json({ error: 'Arquivo ainda não disponível', estado: linha.midia_status || 'ausente' }, 409);
    }

    const faixa = request.headers.get('Range');
    const objeto = await ler(env, linha.midia_chave);
    const mime = linha.midia_mime || objeto.httpMetadata?.contentType || 'application/octet-stream';

    const abre = ABRE_NA_TELA.test(mime), nome = linha.midia_nome || `arquivo-${mensagemId}.${extensaoPorMime(mime)}`;
    const cabecalhos = {
      'Content-Type': abre ? mime : 'application/octet-stream',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      // Mídia de conversa não entra em cache compartilhado.
      'Cache-Control': 'private, max-age=600',
      'Accept-Ranges': 'bytes',
      // O arquivo é exibido, nunca executado.
      'Content-Disposition': abre ? 'inline' : `attachment; filename*=UTF-8''${encodeURIComponent(nome).replace(/['()*]/g, '_')}`,
      'X-Content-Type-Options': 'nosniff',
    };

    if (faixa) {
      const encontrado = faixa.match(/bytes=(\d*)-(\d*)/);
      const total = objeto.size;
      const inicio = encontrado?.[1] ? Number(encontrado[1]) : 0;
      const fim = encontrado?.[2] ? Number(encontrado[2]) : total - 1;
      if (inicio < total && fim >= inicio) {
        const parcial = await env.MIDIA.get(linha.midia_chave, { range: { offset: inicio, length: fim - inicio + 1 } });
        return new Response(parcial.body, {
          status: 206,
          headers: { ...cabecalhos, 'Content-Range': `bytes ${inicio}-${fim}/${total}`, 'Content-Length': String(fim - inicio + 1) },
        });
      }
    }

    return new Response(objeto.body, { headers: { ...cabecalhos, 'Content-Length': String(objeto.size) } });
  } catch (erro) { return errorResponse(erro); }
}
