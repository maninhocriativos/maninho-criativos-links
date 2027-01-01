// Aprender, esquecer e conversar como quem lembra (partes "aprender" e "conversar", migracao 0051 do CRM). So na conversa
// do dono. Quem grava, apaga e marca e o CRM (_lib/sobreEle.ts e _lib/esquecer.ts).

import { McpError } from './_shared.js';
import { falasNovas } from './manitinha-gravar.js';
import { lerConfirmacao, parteLigada } from './manitinha-sim.js';

const DIAS = 3;
const hoje = agora => new Date(agora - 4 * 36e5).toISOString().slice(0, 10);
const invalido = m => { throw new McpError(`Campo inválido: ${m}`, 'campo_invalido'); };
const ler = async (db, chave) => { try { return JSON.parse((await db.prepare('SELECT value FROM settings WHERE key = ?').bind(chave).first())?.value || 'null'); } catch { return null; } };
const gravar = (db, chave, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(chave, JSON.stringify(v)).run();

/** Mensagens que ele mandou esquecer: "telefone|id". A memoria nao le mais; no WhatsApp elas continuam. */
export async function mensagensEsquecidas(db) {
  let r = {};
  try { r = await db.prepare('SELECT phone, mensagem_id FROM manitinha_mensagens_esquecidas').all(); } catch (e) { if (!/no such table/.test(e?.message)) throw e; }
  return new Set((r.results || []).map(m => `${m.phone}|${m.mensagem_id}`));
}

/** Impressao vista em 3 dias diferentes vira jeito. No maximo uma por dia ela pode confirmar com ele. */
export async function comImpressoes(db, lista, pedido, { agora = Date.now(), oferece = true } = {}) {
  const { results } = await db.prepare('SELECT sobre_id AS id, COUNT(*) AS n FROM manitinha_impressoes GROUP BY 1').all();
  const dias = new Map((results || []).map(r => [r.id, r.n]));
  const nova = lista.map(l => {
    if (!l.so_percebi || !l.id) return l;
    const { so_percebi: _s, ...firme } = l, n = dias.get(l.id) || 1;
    return n >= DIAS ? { ...firme, visto_em_dias: n } : { ...l, visto_em_dias: n };
  });
  if (!oferece) return { lista: nova };
  const CHAVE = 'manitinha_confirmar', antes = (await ler(db, CHAVE)) || {}, dia = hoje(agora);
  let id = antes.dia === dia ? (antes.pedido === pedido ? antes.id : '') : undefined;
  if (id === undefined) {
    const ja = new Set(antes.ja || []), escolhida = nova.filter(l => l.so_percebi && l.id && !ja.has(l.id)).sort((a, b) => b.visto_em_dias - a.visto_em_dias)[0];
    if (!escolhida) return { lista: nova };
    id = escolhida.id;
    await gravar(db, CHAVE, { dia, pedido, id, ja: [...ja, id].slice(-200) });
  }
  const qual = nova.find(l => l.id === id);
  return { lista: nova, ...(qual ? { pode_confirmar: { id, o_que: qual.o_que, como: 'Só se a conversa estiver leve e couber: confirme esta impressão com ele, de leve, em uma frase. Em assunto de trabalho, deixe para lá. Confirmou: conheci com este id, a mesma frase e como "disse". Negou: id e texto vazio.' } } : {}) };
}
export const COMO_APRENDER = ' O que está com so_percebi é palpite seu, ainda não é jeito dele: não trate como certo nem pergunte, a menos que seja o de pode_confirmar. Se um palpite se repetiu nesta conversa, mande conheci com o mesmo id e a mesma frase, como "percebi": três dias diferentes confirmam. Algo de uma noite só é momento vivido, não é jeito. Ele disse "não é isso": corrija na mesma resposta, com o id. Correção sobre como tratar ele ou como trabalhar: guarde como tratamento, com como "disse", e siga sempre. '
  + 'Ele pediu para esquecer algo: ache tudo que fala disso nesta leitura e em manitinha_buscar_memoria, e mande os ids em esquecer_de_vez, com os das mensagens em mensagens_esquecidas. Se for só de vocês dois, pergunte antes se é para esquecer mesmo. Depois não repita o conteúdo: diga que esqueceu e que a mensagem continua no WhatsApp.';
export const COMO_CONFIRMAR_ANTES = /O que está com so_percebi você pode confirmar com ele, de leve, no meio da conversa\./;

export const COMO_CONVERSAR = 'Use a lembrança para responder melhor, não para mostrar que lembra: uma por vez, e só se ajudar. Fale do tempo como gente ("semana passada", "lá em dezembro", "faz uns dois meses"); data exata só se ele pedir ou se for trabalho. Ligue os pontos: se ele contou que algo ia acontecer e já passou, pergunte como foi. Não tem certeza: "acho que foi no fim de dezembro, foi isso?". Sem registro: diga que não lembra e peça para ele contar; nunca invente nem complete. Foi buscar na conversa antiga: conte como quem puxou pela memória e diga de quando é. O que está com ja_trouxe você lembrou há poucos dias: só volte se ele puxar. Nunca diga "consta no meu registro", "anotei", "segundo a minha memória" nem o nome de um campo. Se ele disser que você lembrou errado, corrija aqui mesmo, na conversa: não mande ele para tela nenhuma.';
/** As que ja foram usadas nos ultimos 7 dias, para ela nao repetir. */
export async function marcarRepetidas(db, lembrancas, usos, agora = Date.now()) {
  return lembrancas.map(l => { const em = usos.get(l.id); return em && agora - Date.parse(em) < 7 * 864e5 && agora - Date.parse(em) > 2 * 36e5 ? { ...l, ja_trouxe: true } : l; });
}

const ids = (v, max) => [...new Set((Array.isArray(v) ? v : []).map(x => String(x || '').slice(0, 200)).filter(Boolean))].slice(0, max);
/** O que ele mandou esquecer. O que e so dos dois sai depois de ele confirmar, e quem confere a confirmacao e o servidor. */
export async function lerEsquecer(db, args, pedido, agora = Date.now()) {
  const pedidos = ids(args.esquecer_de_vez, 10);
  if (!pedidos.length) return null;
  if (!(await parteLigada(db, 'aprender'))) invalido('esquecer_de_vez está desligado. Use esquecer, apagar_gravada ou conheci com texto vazio.');
  if (pedido.iniciativa) invalido('esquecer_de_vez só vale quando ele pediu nesta conversa');
  const { results } = await db.prepare("SELECT l.id, l.origem_id, l.alcance FROM manitinha_lembrancas l JOIN manitinha_pessoas p ON p.id = l.pessoa WHERE p.dono = 1 AND l.situacao <> 'esquecida' AND (l.id IN (SELECT value FROM json_each(?1)) OR l.origem_id IN (SELECT value FROM json_each(?1)))").bind(JSON.stringify(pedidos)).all();
  const achadas = results || [], falta = pedidos.find(i => !achadas.some(a => a.id === i || a.origem_id === i));
  if (falta) invalido(`esquecer_de_vez: não achei "${falta}". Copie o id de o_que_sei_dele, diario_de_voces, memoria_gravada, gatilhos_de_memoria ou da busca`);
  if (achadas.some(a => a.alcance === 'particular')) {
    const CHAVE = 'manitinha_esquecer', espera = await ler(db, CHAVE), pedida = espera && espera.ts < pedido.ultima_ts && agora - espera.em < 864e5 && pedidos.every(i => espera.ids.includes(i));
    const falas = pedida ? await falasNovas(db, pedido) : [];
    if (!pedida || !falas.some(f => lerConfirmacao([{ body: f }], 1, false).escolha)) {
      await gravar(db, CHAVE, { ids: pedidos, ts: pedido.ultima_ts, em: agora });
      invalido('isto é só de vocês dois. Pergunte antes se é para esquecer mesmo, sem contar tudo de novo, e mande esta resposta sem esquecer_de_vez. Quando ele disser sim, mande os mesmos ids');
    }
  }
  return { campos: { esquecer_de_vez: pedidos, mensagens_esquecidas: ids(args.mensagens_esquecidas, 30) }, recibo: '🗑️ *Esqueci.* A mensagem original continua no seu WhatsApp.' };
}
export const CAMPOS_DE_APRENDER = {
  esquecer_de_vez: { type: 'array', maxItems: 10, items: { type: 'string' }, description: 'Só na conversa do Thiago e só quando ele pedir para esquecer algo: os ids de tudo que fala daquilo. Apaga de vez da sua memória' },
  mensagens_esquecidas: { type: 'array', maxItems: 30, items: { type: 'string' }, description: 'Junto com esquecer_de_vez: os ids das mensagens de onde aquilo saiu' },
};
