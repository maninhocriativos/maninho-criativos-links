// O CRM toca este relógio. Sem sessão, e por isso sem dado nenhum: não recebe nada, não conta nada, e a própria rodada
// limita quantas vezes acontece (ver _vigia.js). O que ela pode fazer é o que faria de qualquer jeito.

import { errorResponse, json } from '../../../../functions/api/_utils.js';
import { vigiarAnuncios } from '../_vigia.js';

export async function onRequestPost(contexto) {
  try {
    const tarefa = vigiarAnuncios(contexto.env);
    if (typeof contexto.waitUntil === 'function') contexto.waitUntil(tarefa.catch(() => {})); else await tarefa;
    return json({ ok: true }, 202);
  } catch (erro) { return errorResponse(erro); }
}
