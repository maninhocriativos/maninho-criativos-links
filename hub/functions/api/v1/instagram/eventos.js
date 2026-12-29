// Fila de eventos da instalação, por cursor.
//
// É assim que a mensagem chega ao CRM: ele pergunta "o que houve depois do id
// N?" e recebe em ordem. Se ficou fora do ar, basta voltar com o último cursor
// que guardou — nada se perde dentro da janela de retenção.

import { json } from '../../../../../functions/api/_utils.js';
import { LIMITE_PADRAO, lerEventos, podarEventos } from '../../_eventos.js';
import { empresaDaInstalacao, rotaDaInstalacao } from '../_base.js';

export const onRequestGet = rotaDaInstalacao(async (contexto) => {
  const { request, env, instalacao } = contexto;
  const url = new URL(request.url);
  const depoisDe = Number(url.searchParams.get('depois_de') || 0);
  const limite = Number(url.searchParams.get('limite') || LIMITE_PADRAO);

  const resultado = await lerEventos(env, { instalacao, depoisDe, limite });

  // Poda o que já passou da janela de recuperação. Sem cron: aproveita a
  // leitura que o próprio CRM faz.
  const poda = podarEventos(env, instalacao);
  if (typeof contexto.waitUntil === 'function') contexto.waitUntil(poda); else await poda;

  return json({
    empresa: empresaDaInstalacao(instalacao),
    retencao_dias: instalacao.retencao_eventos_dias,
    ...resultado,
  });
}, { recurso: 'direct.ler', escopo: 'eventos', limite: 600, janela: 60 });
