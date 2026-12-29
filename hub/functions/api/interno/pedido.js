// O CRM e o conector da Manitinha avisam que há um pedido. Sem sessão: a chamada só leva o id, que não dá para
// adivinhar, e a resposta não traz conteúdo. O que fazer e o resultado ficam no banco (ver _pedidos.js).

import { errorResponse, HttpError, json, readJson } from '../../../../functions/api/_utils.js';
import { executarPedido } from '../_pedidos.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function onRequestPost({ request, env }) {
  try {
    const { id } = await readJson(request, 200);
    if (!UUID.test(String(id || ''))) throw new HttpError(400, 'Pedido inválido');
    await executarPedido(env, id);
    return json({ ok: true });
  } catch (erro) { return errorResponse(erro); }
}
