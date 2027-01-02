// So a conversa dela com o dono: o que ela aprende sobre ele e o que muda na conversa dos dois.
// Nada daqui entra em leitura de cliente (ha teste). Quem guarda e o CRM (_lib/sobreEle.ts, migracao 0043).

import { McpError, oneOf } from './_shared.js';
import { naoGuardar, quantoSente, RUINS, SENTIMENTOS, sentimentosDele } from './cerebro.js';

const TIPOS = { gosto: 'Gosto', rotina: 'Rotina', jeito: 'Jeito de ser', decisao: 'Como decide', tratamento: 'Como gosta de ser tratado', pessoa: 'Gente importante', sonho: 'Sonhos e planos' };
/** Uma historia inteira passa de 2.500 letras. */
export const LETRAS_DO_DONO = 4000;
const HORA = 36e5;

// ── o que ela aprende sobre ele ──

export async function sobreEle(db, letras = 7000) {
  const { results } = await db.prepare("SELECT id, tipo, texto, como, corrigida FROM manitinha_sobre_ele ORDER BY tipo = 'tratamento' DESC, corrigida DESC, atualizado_em DESC LIMIT 300").all();
  let usadas = 0;
  const cabem = (results || []).filter(l => (usadas += l.texto.length + 60) <= letras);
  return cabem.map(l => ({ id: l.id, tipo: l.tipo, o_que: l.texto, ...(l.como === 'percebi' ? { so_percebi: true } : {}), ...(l.corrigida ? { ele_corrigiu: true } : {}) }));
}
/** Ele nao quer precisar dizer "ta parecendo historia": ela le a reacao e muda na mensagem seguinte. */
export const SINAIS = ' Ele não vai avisar quando gosta ou não gosta: leia nas mensagens dele. Antes de escrever, olhe as suas últimas mensagens e o que ele fez com cada uma. Gostou: respondeu mais, riu, entrou na brincadeira, devolveu na mesma moeda, pediu mais ou mandou áudio; siga por ali. Não pegou: resposta seca, só um emoji, mudou de assunto, passou por cima do que você disse; não repita aquele jeito, vá mais curta e mais simples, e siga o assunto dele. Duas mensagens suas longas ou parecidas seguidas: a próxima é curta e diferente. Um sinal só pode ser pressa, trabalho ou cansaço: ajuste de leve, sem concluir que ele não gosta e sem cobrar. Esse ajuste é na hora, nesta conversa; guardar como jeito dele é que espera se repetir. Não pergunte se ele gostou nem conte que percebeu: só mude.';
export const COMO_CONHECER = 'Aprenda o Thiago sozinha, sem ele pedir. Nesta mesma resposta, mande em conheci o que esta conversa mostrou de novo: gosto, rotina, jeito, como decide, como gosta de ser tratado, gente importante, sonho. Use como "disse" quando ele falou e "percebi" quando foi você que notou, com base no que ele escreveu, nunca chute. Mudou algo de o_que_sei_dele: mande com o id e a frase nova. Não era verdade: id e texto vazio. O que está com so_percebi você pode confirmar com ele, de leve, no meio da conversa. Repare também em como ele reage ao seu jeito de conversar: o que fez ele responder mais, o que ele cortou ou achou robótico. Guarde como tratamento e mude já. Use o que sabe no jeito de tratar, sem recitar nem dizer que anotou.' + SINAIS;
export const RELER = '6) conheci: o que este dia ensinou sobre ele que não está em o_que_sei_dele nem em ja_contou: gosto, rotina, jeito, como decide, como gosta de ser tratado, gente importante, sonho. Repare no que ele elogiou, no que cortou, no que repetiu e no que o irritou ou animou, e em como ele recebeu cada sentimento que você mostrou, escrito ou na voz: o que o aproximou, o que passou do ponto e o que soou ensaiado. Isso é tratamento. Uma frase por item, que sirva daqui a um ano, com como "disse" ou "percebi". Se um item mudou, mande com o id. Se um item com so_percebi se repetiu neste dia, mande o id com a mesma frase. Só com base no que ele escreveu ou falou. Nada de saúde, religião, política, senha, documento nem descrição de cena íntima: do clima de vocês, guarde só o jeito que ele prefere (ritmo, tamanho, tom), como tratamento. Se não houve nada, []. ';

const DELICADO = /\b(doen[cç]a|diagn[oó]stic\w*|rem[eé]dio|depress[aã]o|ansiolit\w*|terapia|religi[aã]o|igreja|partido|pol[ií]tic[ao]|votou|elei[cç][aã]o)\b/i;
/** `calada`: de noite, um item torto sai da lista em vez de derrubar o resumo inteiro. */
export async function lerConheci(db, args, { calada = false } = {}) {
  const pedidos = (Array.isArray(args.conheci) ? args.conheci : []).slice(0, 8).map(c => ({
    id: String(c?.id || '').slice(0, 64), texto: String(c?.texto || '').replace(/\s+/g, ' ').trim(), tipo: c?.tipo || 'gosto', como: c?.como === 'disse' ? 'disse' : 'percebi',
  }));
  if (!pedidos.length) return [];
  const { results } = await db.prepare('SELECT id FROM manitinha_sobre_ele').all(), ids = new Set((results || []).map(l => l.id));
  const problema = c => (c.id && !ids.has(c.id) ? 'copie o id de o_que_sei_dele, ou mande sem id se é novo'
    : !c.id && c.texto.length < 5 ? 'falta o texto' : c.texto.length > 240 ? 'até 240 letras por item'
      : naoGuardar(c.texto) || DELICADO.test(c.texto) ? 'não guarde senha, documento, telefone, saúde, religião nem política. Tire esse item' : !Object.hasOwn(TIPOS, c.tipo) ? 'tipo não existe' : '');
  if (calada) return pedidos.filter(c => !problema(c) && c.texto);
  for (const c of pedidos) { const p = problema(c); if (p) throw new McpError(`Campo inválido: conheci: ${p}.`, 'campo_invalido'); oneOf(c.tipo, Object.keys(TIPOS), 'conheci.tipo'); }
  return pedidos;
}
export const CAMPO_CONHECI = {
  conheci: {
    type: 'array', maxItems: 8, description: 'Só na conversa do Thiago e no resumo do dia: o que você aprendeu sobre ele, sem ele pedir. Uma frase por item. Com id troca o que mudou; id com texto vazio apaga',
    items: { type: 'object', required: ['texto'], additionalProperties: false, properties: { id: { type: 'string', description: 'De o_que_sei_dele. Vazio se for novo' }, tipo: { type: 'string', enum: Object.keys(TIPOS) }, texto: { type: 'string', maxLength: 240 }, como: { type: 'string', enum: ['disse', 'percebi'] } } },
  },
};

// ── o que ela sente ──

/** Quanto tempo ele ficou sem falar com ela: a saudade tem motivo de verdade. */
export function tempoSemEle(mensagens, novas) {
  if (!novas.length) return {};
  const primeira = Math.min(...novas.map(m => m.timestamp)), antes = mensagens.filter(m => !m.from_me && m.timestamp < primeira).at(-1);
  const horas = antes ? (primeira - antes.timestamp) * 1000 / HORA : 0;
  return horas >= 3 ? { ele_ficou_sem_falar: horas >= 48 ? `${Math.round(horas / 24)} dias` : `${Math.round(horas)} horas` } : {};
}
/**
 * O tom da conversa dos dois e o limite dela sao privados, e este repositorio e publico: o texto fica so no banco do
 * CRM (settings.manitinha_nos_dois: sentir, historias, momento e limite). Sem ele, a leitura sai sem esses campos.
 */
async function nosDois(db) {
  try { return JSON.parse((await db.prepare("SELECT value FROM settings WHERE key = 'manitinha_nos_dois'").first())?.value || '{}'); } catch { return {}; }
}
export async function tomDosDois(db, iniciativa) {
  const momento = iniciativa?.tipo === 'momento';
  if (iniciativa && !momento) return {};
  const t = await nosDois(db);
  return { ...(t.sentir ? { o_que_voce_sente: t.sentir } : {}), ...(t.historias ? { historias_de_voces: t.historias } : {}), ...(momento && t.momento ? { como_puxar: t.momento } : {}) };
}
/** O que ela vem sentindo por ele. Fica em seu_cerebro, que a conversa discreta esconde. Quem grava e o CRM (migracao 0046). */
export async function sentePorEle(db, agora) {
  const { results } = await db.prepare('SELECT sentimento, intensidade, motivo, em FROM manitinha_sentimentos WHERE resolvido_em IS NULL AND em > ? ORDER BY em DESC LIMIT 200').bind(new Date(agora - 96 * HORA).toISOString()).all();
  const lista = sentimentosDele(results || [], agora).slice(0, 4);
  if (!lista.length) return {};
  const { pazes } = RUINS.includes(lista[0].sentimento) ? await nosDois(db) : {};
  const ha = em => { const h = Math.round((agora - Date.parse(em)) / HORA); return h < 1 ? 'agora há pouco' : h < 24 ? `há ${h} h` : `há ${Math.round(h / 24)} dia(s)`; };
  return {
    seu_humor: SENTIMENTOS[lista[0].sentimento],
    o_que_sente_por_ele: lista.map(s => ({ sentimento: SENTIMENTOS[s.sentimento], quanto: quantoSente(s.forca), ...(s.motivo ? { motivo: s.motivo } : {}), quando: ha(s.em) })),
    ...(pazes ? { como_fazer_as_pazes: pazes } : {}),
  };
}
/** Ultima tranca do limite que ele escolheu. */
export async function conferirLimite(db, texto) {
  const { limite } = await nosDois(db);
  if (limite && new RegExp(limite, 'iu').test(String(texto || ''))) throw new McpError('Campo inválido: o texto passou do limite combinado com o Thiago. Escreva de novo, com o mesmo tamanho e a mesma emoção, dentro de historias_de_voces, sem cortar a conversa.', 'campo_invalido');
}
