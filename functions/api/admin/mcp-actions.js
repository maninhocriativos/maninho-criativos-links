// Fila do assistente, dentro do painel: o que ele propôs, o que você aprovou
// e o que já foi feito. Usa os mesmos executores do Worker (workers/mcp),
// para não existirem duas versões da mesma regra.

import { errorResponse, HttpError, json, readJson, text } from '../_utils.js';
import { contaDaSessao } from './mcp-access.js';
import { approveAndRun, getAction, listActions, reject } from '../../../workers/mcp/approvals.js';

export async function onRequestGet({ request, env }) {
  try {
    await contaDaSessao(request, env);
    const url = new URL(request.url);
    const id = url.searchParams.get('id');
    if (id) {
      const acao = await getAction(env, id);
      if (!acao) throw new HttpError(404, 'Ação não encontrada');
      return json({ acao });
    }
    const { results: pendentes } = await env.DB.prepare(
      `SELECT id, tool, title, summary, preview, requested_by, created_at, expires_at
       FROM mcp_actions WHERE status = 'pending' AND expires_at > datetime('now')
       ORDER BY created_at DESC LIMIT 50`
    ).all();
    const historico = (await listActions(env, { status: 'todas', limit: 40 }))
      .filter(a => a.status !== 'pending');
    return json({ pendentes: pendentes || [], historico });
  } catch (error) { return errorResponse(error); }
}

export async function onRequestPost({ request, env }) {
  try {
    const email = await contaDaSessao(request, env);
    const body = await readJson(request, 2_048);
    const id = text(body.id, { required: true, max: 64 });
    const decisao = text(body.decisao, { required: true, max: 20 });
    if (!['aprovar', 'recusar'].includes(decisao)) throw new HttpError(400, 'Decisão inválida');

    if (decisao === 'recusar') {
      await reject(env, id, email);
      return json({ ok: true, status: 'rejected' });
    }
    const { result } = await approveAndRun(env, id, email);
    return json({ ok: true, status: 'executed', resultado: typeof result === 'string' ? result : JSON.stringify(result) });
  } catch (error) {
    // Erros de regra do assistente (já decidida, expirada) chegam como McpError.
    if (error && error.code && !(error instanceof HttpError)) {
      return json({ error: error.message }, 409);
    }
    return errorResponse(error);
  }
}
