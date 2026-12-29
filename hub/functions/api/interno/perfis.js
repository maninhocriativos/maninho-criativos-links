// O CRM avisa que mostrou uma conversa ainda sem nome. Sem sessão, e por isso sem dado nenhum: a chamada não diz quem,
// a resposta não conta nada, e só se busca o que está pendente (a própria fila limita as tentativas por contato).

import { errorResponse, json } from '../../../../functions/api/_utils.js';
import { ambienteAtual, configMeta, empresaInterna } from '../_hub.js';
import { atualizarPerfis } from '../_perfis.js';

export async function onRequestPost(contexto) {
  const { env } = contexto;
  try {
    const empresa = await env.DB.prepare('SELECT id FROM hub_companies WHERE slug = ?').bind(empresaInterna(env)).first();
    if (empresa) {
      const { graph_version: graphVersion } = await configMeta(env);
      const tarefa = atualizarPerfis(env, { companyId: empresa.id, ambiente: ambienteAtual(env), graphVersion, limite: 8 });
      if (typeof contexto.waitUntil === 'function') contexto.waitUntil(tarefa); else await tarefa;
    }
    return json({ ok: true }, 202);
  } catch (erro) { return errorResponse(erro); }
}
