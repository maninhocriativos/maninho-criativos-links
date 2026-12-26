// Envio de áudio, imagem ou vídeo pelo painel.
//
// O navegador manda os bytes crus com o Content-Type do arquivo — sem
// multipart, que só traria parsing para nada. A duração do áudio, quando o
// navegador consegue medir, vem no cabeçalho X-Midia-Duracao.

import { HttpError, errorResponse, integer, json } from '../../../../../functions/api/_utils.js';
import { limparParaLog } from '../../_meta.js';
import { ambienteAtual, configMeta, exigirCaixaInterna, exigirCsrf, exigirSessao, origemConfiavel, registrar } from '../../_hub.js';
import { enviarAnexo } from '../../_envio.js';
import { LIMITE_BYTES } from '../../_midia.js';

export async function onRequestPost({ request, env, params }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const empresa = await exigirCaixaInterna(env, sessao);
    const ambiente = ambienteAtual(env);
    const conversaId = integer(params.id, { min: 1, max: 100_000_000 });

    const declarado = Number(request.headers.get('content-length') || 0);
    if (declarado > LIMITE_BYTES) throw new HttpError(413, 'Arquivo grande demais. O limite é 25 MB.');

    const conversa = await env.DB.prepare(
      `SELECT c.id, c.ig_account_id, c.participante_id, c.ultima_entrada_em,
              ig.status AS conta_status, emp.retencao_mensagens
         FROM hub_conversations c
         JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
         JOIN hub_companies emp ON emp.id = c.company_id
        WHERE c.id = ? AND c.company_id = ? AND ig.ambiente = ? AND ig.status <> 'desconectado'`
    ).bind(conversaId, empresa.id, ambiente).first();
    if (!conversa) throw new HttpError(404, 'Conversa não encontrada nesta empresa');

    const corpo = await request.arrayBuffer();
    if (corpo.byteLength > LIMITE_BYTES) throw new HttpError(413, 'Arquivo grande demais. O limite é 25 MB.');

    const config = await configMeta(env);
    let enviada;
    try {
      enviada = await enviarAnexo(env, {
        empresa, conversa, corpo,
        mime: (request.headers.get('content-type') || '').split(';')[0].trim(),
        duracao: Number(request.headers.get('x-midia-duracao') || 0),
        ambiente, graphVersion: config.graph_version, origem: origemConfiavel(env),
      });
    } catch (erro) {
      // limparParaLog: a mensagem de erro pode trazer URL assinada ou token
      // vindos da Meta. A trilha guarda o motivo, nunca o segredo.
      await registrar(env, {
        ator: sessao.email, acao: 'enviar_anexo', companyId: empresa.id,
        resultado: 'erro', detalhe: limparParaLog(erro?.message).slice(0, 180),
      });
      throw erro;
    }
    await registrar(env, { ator: sessao.email, acao: 'enviar_anexo', companyId: empresa.id, detalhe: enviada.midia_tipo });

    return json({ ok: true, mensagem: enviada });
  } catch (erro) { return errorResponse(erro); }
}
