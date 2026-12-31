// Áudio, imagem ou vídeo pelo Messenger. O navegador manda os bytes crus, como no Instagram.

import { HttpError, errorResponse, json } from '../../../../../../functions/api/_utils.js';
import { exigirCaixaInterna, exigirCsrf, exigirSessao, registrar } from '../../../_hub.js';
import { conversaDoMessenger, responderMessenger } from '../../../_facebook.js';
import { LIMITE_BYTES } from '../../../_midia.js';

export async function onRequestPost({ request, env, params }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const empresa = await exigirCaixaInterna(env, sessao);
    if (Number(request.headers.get('content-length') || 0) > LIMITE_BYTES) throw new HttpError(413, 'Arquivo grande demais. O limite é 25 MB.');
    const conversa = await conversaDoMessenger(env, params.id);
    if (!conversa || conversa.company_id !== empresa.id) throw new HttpError(404, 'Conversa não encontrada.');
    const corpo = await request.arrayBuffer();
    if (!corpo.byteLength) throw new HttpError(400, 'O arquivo chegou vazio.');
    if (corpo.byteLength > LIMITE_BYTES) throw new HttpError(413, 'Arquivo grande demais. O limite é 25 MB.');
    const anotar = resultado => registrar(env, { ator: sessao.email, acao: 'responder_messenger', companyId: empresa.id, alvo: conversa.perfil, resultado, detalhe: 'anexo' });
    let mensagem;
    try { mensagem = await responderMessenger(env, conversa, { corpo, mime: (request.headers.get('content-type') || '').split(';')[0].trim() }); } catch (erro) { await anotar('erro'); throw erro; }
    await anotar('ok');
    return json({ ok: true, mensagem });
  } catch (erro) { return errorResponse(erro); }
}
