// "Grava na memoria": quando o dono pede, a resposta so sai com o registro junto, e o comprovante quem escreve e o servidor.

import { McpError, requireText } from './_shared.js';

const limpo = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const PEDIU = new RegExp([
  String.raw`\b(grav[ae]r?|guard[ae]r?|salv[ae]r?|registr[ae]r?|anot[ae]r?|coloc[ae]r?|bot[ae]|poe)\b.{0,60}\b(memoria|cabeca|cabecinha)\b`,
  String.raw`\bmemoriz[ae]r?\b`,
  String.raw`\b(grav[ae]|guard[ae]|salv[ae]) (ai|isso|isto|que|essa informacao|essa data|esse dado|esse nome)\b`,
  String.raw`\b(para|pra) (voce |vc )?(nao|nunca|nao se) (mais )?esquecer\b`,
  String.raw`\b(nao|nunca) (se |te )?esquec(a|e|as) (mais )?(disso|disto|isso|que)\b`,
].join('|'));
const NAO_E_PEDIDO = /\bnao (precisa |e pra |e para )?(grav|guard|salv|memoriz|registr|anot)|\b(voce|vc) (consegue|gravou|guardou|salvou|lembra)\b/;
export const pediuParaGravar = textos => textos.some(t => limpo(t).split(/(?<=[.!?\n])\s*/).some(f => !f.includes('?') && PEDIU.test(f) && !NAO_E_PEDIDO.test(f)));

export const ORIENTACAO = 'Ele pediu para você gravar na memória. Mande em gravar, nesta mesma resposta, uma frase completa por fato, que se entenda sozinha daqui a um ano: quem é, o que é e a data, se houver. Se já existe em memoria_gravada e mudou, mande com o id. Tem hora para lembrar? Além de gravar, agenda. O comprovante o sistema junta sozinho: não escreva outro.';
const COMO_USAR = 'O que o Thiago mandou você gravar, uma por uma. Vale mais do que qualquer outra lembrança sua. Consulte antes de responder e use sem recitar.';

// O que ele mandou e ainda nao foi respondido, com o que disse nos audios.
export async function falasNovas(db, pedido) {
  const feito = await db.prepare("SELECT MAX(ultima_ts) AS ts FROM manitinha_pedidos WHERE phone = ? AND situacao IN ('enviada', 'passou_para_mim')").bind(pedido.phone).first();
  const { results } = await db.prepare(
    `SELECT m.body, l.texto FROM whatsapp_messages m LEFT JOIN manitinha_leituras l ON l.phone = m.phone AND l.timestamp = m.timestamp AND l.id = m.id AND l.estado = 'pronta' AND m.media ->> 'tipo' = 'audio'
      WHERE m.phone = ? AND m.from_me = 0 AND m.timestamp > ? ORDER BY m.timestamp DESC LIMIT 20`
  ).bind(pedido.phone, Math.max(feito?.ts || 0, pedido.ultima_ts - 3600)).all();
  return (results || []).flatMap(m => [m.body, m.texto]).filter(Boolean);
}

/** So na conversa dele. Fica numa tabela propria (migracao 0039 do CRM), que ele ve em Assistente Claude > Memoria. */
export async function memoriaGravada(db) {
  const { results } = await db.prepare('SELECT id, texto, atualizado_em FROM manitinha_gravadas ORDER BY atualizado_em DESC LIMIT 300').all();
  return results?.length ? { memoria_gravada: { como_usar: COMO_USAR, lista: results.map(l => ({ id: l.id, o_que: l.texto, desde: new Date(Date.parse(l.atualizado_em) - 4 * 36e5).toISOString().slice(0, 10) })) } } : {};
}

/** Ele pediu para gravar: sem o registro, a resposta volta. Devolve o que o CRM grava e o comprovante. */
export async function lerGravar(db, args, { pediu, preparou }) {
  const motivo = args.nao_gravei ? requireText(args.nao_gravei, 'nao_gravei', { max: 200 }) : '';
  const gravar = (Array.isArray(args.gravar) ? args.gravar : []).slice(0, 8).map(g => ({ texto: requireText(g?.texto, 'gravar.texto', { max: 400 }).replace(/\s+/g, ' '), id: String(g?.id || '').slice(0, 64) }));
  const apagar = [...new Set((Array.isArray(args.apagar_gravada) ? args.apagar_gravada : []).slice(0, 8).map(id => String(id).slice(0, 64)))];
  if (pediu && !preparou && !gravar.length && !apagar.length && !motivo) {
    throw new McpError('Ele pediu para gravar na memória e nada foi gravado. Mande de novo com gravar: [{"texto": "a frase completa"}]. Se já está em memoria_gravada, mande a mesma frase com o id. Se era para apagar, use apagar_gravada. Se não dá mesmo para gravar, diga o motivo em nao_gravei.', 'nada_gravado');
  }
  if (gravar.some(g => SEGREDO.test(limpo(g.texto)))) throw new McpError('Campo inválido: gravar não guarda senha, código de acesso nem número de cartão. Grave o resto, e o que ficou de fora explique em nao_gravei.', 'campo_invalido');
  const ids = [...apagar, ...gravar.map(g => g.id).filter(Boolean)];
  const antes = new Map(ids.length ? ((await db.prepare('SELECT id, texto FROM manitinha_gravadas WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(ids)).all()).results || []).map(l => [l.id, l.texto]) : []);
  if (ids.some(id => !antes.has(id))) throw new McpError('Campo inválido: copie o id de memoria_gravada. Para gravar algo novo, mande sem id.', 'campo_invalido');
  const recibo = [
    ...gravar.map(g => `🧠 *${g.id && antes.get(g.id) !== g.texto ? 'Corrigi na memória' : 'Gravei na memória'}:* ${g.texto}`),
    ...(motivo ? [`⚠️ *Não gravei na memória:* ${motivo}`] : []),
    ...apagar.map(id => `🗑️ *Apaguei da memória:* ${antes.get(id)}`),
  ].join('\n');
  return { campos: { ...(gravar.length ? { gravar } : {}), ...(apagar.length ? { apagar_gravada: apagar } : {}) }, recibo };
}
const SEGREDO = /\b(senha|password|cvv|token|codigo de (acesso|seguranca|verificacao))\b.{0,20}(:|=| e | eh )|\b(\d[ .-]?){15,16}\b/;

export const CAMPOS_DE_GRAVAR = {
  gravar: {
    type: 'array', maxItems: 8, description: 'Só na conversa do Thiago e só quando ele mandar gravar, guardar na memória ou não esquecer: a memória definitiva, que ele vê no CRM. Uma frase completa por fato. O que você quer lembrar por conta própria continua em lembrar',
    items: { type: 'object', required: ['texto'], additionalProperties: false, properties: { texto: { type: 'string', maxLength: 400 }, id: { type: 'string', description: 'De memoria_gravada, para corrigir. Vazio se for nova' } } },
  },
  nao_gravei: { type: 'string', maxLength: 200, description: 'Só se ele pediu para gravar e não dá (senha, cartão) ou não era pedido de gravar: o motivo, em uma frase. O sistema mostra a ele. Não use para fugir de gravar' },
  apagar_gravada: { type: 'array', maxItems: 8, items: { type: 'string' }, description: 'Ids de memoria_gravada que ele mandou esquecer' },
};
