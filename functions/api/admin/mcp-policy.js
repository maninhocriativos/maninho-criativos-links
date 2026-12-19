// Permissões do assistente: para cada ação, se ela espera a sua aprovação
// ou se você já autorizou e ela pode executar na hora.

import { errorResponse, json, readJson, text } from '../_utils.js';
import { contaDaSessao } from './mcp-access.js';
import { definirPolitica, listarPoliticas } from '../../../workers/mcp/approvals.js';

export async function onRequestGet({ request, env }) {
  try {
    await contaDaSessao(request, env);
    return json({ acoes: await listarPoliticas(env) });
  } catch (error) { return errorResponse(error); }
}

export async function onRequestPut({ request, env }) {
  try {
    const email = await contaDaSessao(request, env);
    const body = await readJson(request, 2_048);
    const tool = text(body.tool, { required: true, max: 60 });
    const mode = text(body.mode, { required: true, max: 20 });
    const resultado = await definirPolitica(env, tool, mode, email);
    return json({ ok: true, ...resultado });
  } catch (error) {
    if (error && error.code && !error.status) return json({ error: error.message }, 400);
    return errorResponse(error);
  }
}
