// A memoria arrumada do dono (parte "arrumada"): os fatos sobre ele num lugar so, sem repeticao e com data.
// Quem arruma e o CRM (_lib/lembrancas.ts, migracao 0047). As tabelas de antes continuam iguais, e o que e so dos dois
// (diario, elogios, como trata-lo) segue vindo de la, palavra por palavra. So entra na leitura dele.

import { LugarErrado } from './manitinha-partes.js';

const TETO = 20000; // passou disso, ficam as mais importantes, e a busca por sentido acha o resto
const local = iso => new Date(Date.parse(iso) - 4 * 36e5).toISOString().slice(0, 10);
const limpa = l => l.replace(/^\s*-\s*/, '').replace(/\s+/g, ' ').trim();
const COMO_USAR = 'O que você sabe sobre ele, sem repetição. "antes" é como era: serve para dizer "antes você preferia", nunca como se ainda valesse. so_percebi é impressão sua, não certeza.';

/** { o_que_sei_dele, privado }: a lista unica e o "so entre voces" sem os fatos que foram para ela. */
// Rotina perde forca com o tempo, mais devagar se for importante ou usada. Some da leitura, nunca do banco nem da busca.
const fraca = (l, agora) => l.tipo === 'rotina' && l.importancia < 5 && agora - Math.max(Date.parse(l.aconteceu_em), Date.parse(l.usada_em) || 0) > (60 * l.importancia + 30 * Math.min(l.usos || 0, 6)) * 864e5;
export async function memoriaArrumada(db, sobreEle, privado, { perdeForca = false, agora = Date.now() } = {}) {
  const { results } = await db.prepare(
    `SELECT l.id, l.tipo, l.texto, l.aconteceu_em, l.quem, l.nota, l.situacao, l.trocada_por, l.trocada_em, l.origem, l.origem_id, l.alcance, l.importancia, p.dono${perdeForca ? ', l.usos, l.usada_em' : ''}
       FROM manitinha_lembrancas l JOIN manitinha_pessoas p ON p.id = l.pessoa
      WHERE p.dono = 1 AND l.alcance = 'dono' AND l.texto IS NOT NULL ORDER BY l.importancia DESC, l.aconteceu_em DESC LIMIT 1500`).all();
  const todas = results || [];
  if (!todas.length) throw new Error('a memória ainda não foi arrumada');
  if (todas.some(l => l.dono !== 1 || l.alcance !== 'dono')) throw new LugarErrado('lembrança de outro lugar');

  const sairam = new Set(todas.filter(l => l.origem === 'privado' && l.tipo !== 'instrucao').map(l => l.texto));
  const dele = new Map(sobreEle.map(s => [s.id, s])), antes = new Map();
  // So a troca de verdade vira "antes": a repetida dizia o mesmo.
  for (const l of todas) if (l.situacao === 'substituida' && l.nota === 'mudou' && l.trocada_por) antes.set(l.trocada_por, l);
  let letras = 0;
  // O CRM arruma a cada 5 minutos: o que ele corrigiu ou ela aprendeu agora ha pouco vale ja, direto da origem.
  const conhecidas = new Set(todas.filter(l => l.origem === 'sobre_ele').map(l => l.origem_id));
  const novas = sobreEle.filter(s => s.tipo !== 'tratamento' && !conhecidas.has(s.id));
  const lista = todas.filter(l => l.situacao === 'valendo' && l.tipo !== 'instrucao' && l.origem !== 'gravada' && !(perdeForca && fraca(l, agora)) && (l.origem !== 'sobre_ele' || dele.has(l.origem_id))).map(l => {
    const a = antes.get(l.id), s = l.origem === 'sobre_ele' ? dele.get(l.origem_id) : null;
    return {
      ...(s ? { id: s.id } : {}), tipo: l.tipo, o_que: s?.o_que || l.texto, desde: local(l.aconteceu_em), ...(l.quem === 'percebi' ? { so_percebi: true } : {}), ...(s?.ele_corrigiu ? { ele_corrigiu: true } : {}),
      ...(l.nota ? { nota: l.nota } : {}), ...(a ? { antes: `${a.texto} (até ${local(a.trocada_em)})` } : {}),
    };
  }).filter(l => (letras += l.o_que.length + 80) <= TETO);
  return {
    o_que_sei_dele: [...sobreEle.filter(s => s.tipo === 'tratamento'), ...novas, ...lista], como_usar_o_que_sei: COMO_USAR,
    privado: String(privado || '').split('\n').filter(l => !/^\s*-\s/.test(l) || !sairam.has(limpa(l))).join('\n'),
  };
}
