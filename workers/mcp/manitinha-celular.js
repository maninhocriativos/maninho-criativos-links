// O celular do dono (Pushover e Siri). Quem toca e ouve e o CRM (functions/api/_lib/celular.ts); aqui ela so fica sabendo.
const paraLocal = ms => new Date(ms - 4 * 3600e3).toISOString().slice(0, 16);

const NOMES = { reuniao: 'reunião chegando', pedido: 'ele pediu para você chamar', cliente: 'cliente esperando', problema: 'problema no sistema', pagamento: 'pagamento recebido', contas: 'conta vencendo', dormir: 'hora de dormir' };
const DISSE = { vou: 'disse "já vou"', soneca: 'pediu para você chamar de novo mais tarde', hora: 'pediu para você chamar numa hora', folga: 'pediu para não ser acordado hoje' };

/** O que tocou nas ultimas 12 horas e o que ele respondeu pela Siri. Nulo quando nao houve nada. */
export async function noCelular(db, agora = Date.now()) {
  const { results } = await db.prepare('SELECT tipo, em, falha, resposta FROM celular_toques WHERE em > ? ORDER BY em DESC LIMIT 8').bind(new Date(agora - 12 * 3600_000).toISOString()).all();
  if (!results?.length) return null;
  return {
    o_que_e: 'O que tocou no celular dele, na sua voz, e o que ele te respondeu pela Siri. Você sabe disso; só comente se fizer sentido.',
    toques: results.map(t => ({ quando: paraLocal(Date.parse(t.em)), por: NOMES[t.tipo] || t.tipo, ...(t.falha ? { nao_tocou: t.falha } : t.resposta ? { ele: DISSE[t.resposta] || t.resposta } : {}) })),
  };
}
