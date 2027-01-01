// Semana, mes e ano da Manitinha (parte "tempo", migracao 0050 do CRM): o que ela le para escrever cada resumo, a
// conferencia de que nada foi inventado, e o que entra na leitura do dono. Quem pede, guarda e refaz quando ele corrige um
// dia e o CRM (_lib/memoria.ts). Tudo preso ao telefone do pedido.

import { COMO_RESUMIR_O_CLIENTE, fontesDoCliente, RESUMO_DO_CLIENTE } from './manitinha-clientes.js';

const DIA = 864e5;
const json = t => { try { return t ? JSON.parse(t) : null; } catch { return null; } };
const todos = p => p.then(r => r.results || []).catch(e => { console.error('[tempo]', e?.message); return []; });
const somar = (dia, n) => new Date(Date.parse(`${dia}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10);
const inicioDo = dia => Date.parse(`${dia}T04:00:00Z`) / 1000;
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const nomeDoMes = dia => `${MESES[Number(dia.slice(5, 7)) - 1]} de ${dia.slice(0, 4)}`;
const fimDoMes = dia => new Date(Date.UTC(Number(dia.slice(0, 4)), Number(dia.slice(5, 7)), 0, 12)).toISOString().slice(0, 10);

export const TEMPO = { resumo_da_semana: 900, resumo_do_mes: 1200, resumo_do_ano: 2000, resumo_do_cliente: RESUMO_DO_CLIENTE };
const SEM_FONTE = 'Toda frase precisa vir do que está aqui: o que não tem de onde saiu, fica de fora. Copie nomes, valores e datas como estão, não some nem calcule. Como ele estava, só se ele disse. Nada íntimo, nenhum documento, telefone ou senha. ';
const INTERNO = 'Trabalho interno: ninguém escreveu e nada será enviado. ', COMO = 'Chame manitinha_responder uma vez, com ficar_quieta, texto vazio e resumo_do_dia com o texto, ';
export const COMO_JUNTAR = {
  resumo_da_semana: `${INTERNO}Junte estes dias em um resumo da semana do Thiago. ${COMO}de até 900 letras: o que aconteceu, o que ele decidiu, o que ficou aberto e como ele estava. ${SEM_FONTE}`,
  resumo_do_mes: `${INTERNO}Escreva o resumo de um mês do Thiago, a partir das semanas, dos dias soltos e das lembranças do mês. ${COMO}de até 1200 letras: os assuntos do mês e como cada um terminou, decisões, valores e o que ficou aberto. Preencha também momentos_marcantes, de 1 a 10: dia e uma frase do que ele vai querer lembrar daqui a um ano. ${SEM_FONTE}`,
  resumo_do_cliente: COMO_RESUMIR_O_CLIENTE,
  resumo_do_ano: `${INTERNO}Escreva o resumo de um ano do Thiago, a partir dos meses e dos momentos marcantes. ${COMO}de até 2000 letras: o que marcou, o que mudou, o que ele decidiu e o que passou para o ano seguinte. Se faltam meses, diga de quando a quando vai. ${SEM_FONTE}`,
};
const DO_PASSADO = 'Nesta semana vocês dois ainda não conversavam como hoje: o resumo sai das conversas de trabalho dele com os clientes. Conte o que aconteceu na Maninho, com quem, o que foi combinado, entregue, pago ou ficou aberto. "equipe" é o Thiago ou alguém da Maninho: não diga que foi ele se não der para saber. Conversa sem importância, deixe de fora. ';

/** As conversas de trabalho de uma semana antiga, juntas por pessoa, encurtadas ate caber. */
async function conversasDeTrabalho(db, dono, de, ate, cabe = 60000) {
  const linhas = await todos(db.prepare(
    `SELECT m.phone, COALESCE(NULLIF(c.apelido, ''), c.name, c.push_name, 'sem nome') AS nome, m.timestamp, m.from_me, COALESCE(NULLIF(CASE WHEN l.estado = 'pronta' THEN l.texto END, ''), m.body) AS texto
       FROM whatsapp_messages m LEFT JOIN whatsapp_chats c ON c.phone = m.phone LEFT JOIN manitinha_leituras l ON l.phone = m.phone AND l.timestamp = m.timestamp AND l.id = m.id
      WHERE m.timestamp >= ?1 AND m.timestamp < ?2 AND m.body <> '' AND m.phone <> ?3
        AND m.phone IN (SELECT phone FROM whatsapp_messages WHERE timestamp >= ?1 AND timestamp < ?2 AND from_me = 1 AND autor IS NULL) ORDER BY m.phone, m.timestamp, m.id LIMIT 3000`).bind(de, ate, dono).all());
  let corte = 400, saida;
  do {
    const por = new Map();
    for (const m of linhas) {
      const t = String(m.texto).replace(/\s+/g, ' ').trim(), q = new Date((m.timestamp - 14400) * 1000).toISOString();
      if (!por.has(m.phone)) por.set(m.phone, { com: /\d{6,}/.test(m.nome.replace(/[\s()+-]/g, '')) ? 'sem nome' : m.nome, conversa: [] });
      por.get(m.phone).conversa.push(`${q.slice(8, 10)}/${q.slice(5, 7)} ${m.from_me ? 'equipe' : 'pessoa'}: ${t.length > corte ? `${t.slice(0, corte)}…` : t}`);
    }
    saida = [...por.values()]; corte = Math.floor(corte / 1.6);
  } while (corte > 30 && JSON.stringify(saida).length > cabe);
  return saida;
}

/** O que ela tem para escrever o resumo. Lido de novo na entrega, para conferir. */
export async function fontesDo(db, phone, { tipo, dia, passado, telefone }) {
  if (tipo === 'resumo_do_cliente') return fontesDoCliente(db, { telefone, dia });
  const dias = (de, ate) => todos(db.prepare("SELECT dia, texto FROM manitinha_resumos WHERE phone = ? AND tipo = 'dia' AND dia BETWEEN ? AND ? ORDER BY dia").bind(phone, de, ate).all());
  const mostrar = l => l.map(d => ({ dia: d.dia, resumo: d.texto }));
  if (tipo === 'resumo_da_semana') {
    const [l, trabalho] = await Promise.all([dias(dia, somar(dia, 6)), passado ? conversasDeTrabalho(db, phone, inicioDo(dia), inicioDo(somar(dia, 7))) : []]);
    return { semana_de: dia, ate: somar(dia, 6), ...(passado ? { orientacao: DO_PASSADO } : {}), dias: mostrar(l), ...(trabalho.length ? { conversas_de_trabalho: trabalho } : {}) };
  }
  if (tipo === 'resumo_do_mes') {
    const fim = fimDoMes(dia);
    const [semanas, l, fatos] = await Promise.all([
      todos(db.prepare("SELECT dia, texto FROM manitinha_resumos WHERE phone = ? AND tipo = 'semana' AND dia BETWEEN ? AND ? ORDER BY dia").bind(phone, somar(dia, -6), fim).all()),
      dias(dia, fim),
      // So fatos, nunca o particular. O texto ja vem sem dado protegido.
      todos(db.prepare("SELECT texto, aconteceu_em FROM manitinha_lembrancas WHERE pessoa = (SELECT id FROM manitinha_pessoas WHERE dono = 1) AND alcance = 'dono' AND situacao IN ('valendo', 'arquivo') AND tipo <> 'instrucao' AND origem <> 'privado' AND importancia >= 4 AND texto IS NOT NULL AND aconteceu_em >= ? AND aconteceu_em < ? ORDER BY aconteceu_em LIMIT 80").bind(new Date(inicioDo(dia) * 1000).toISOString(), new Date(inicioDo(somar(fim, 1)) * 1000).toISOString()).all()),
    ]);
    const coberto = d => semanas.some(s => d >= s.dia && d <= somar(s.dia, 6));
    return {
      mes: nomeDoMes(dia), de: dia, ate: fim,
      semanas: semanas.map(s => ({ semana_de: s.dia, ate: somar(s.dia, 6), ...(s.dia < dia || somar(s.dia, 6) > fim ? { atencao: 'Parte desta semana é de outro mês.' } : {}), resumo: s.texto })),
      dias: mostrar(l.filter(d => !coberto(d.dia))), lembrancas_do_mes: fatos.map(f => ({ dia: new Date(Date.parse(f.aconteceu_em) - 4 * 36e5).toISOString().slice(0, 10), o_que: f.texto })),
    };
  }
  const meses = await todos(db.prepare("SELECT dia, texto, momentos FROM manitinha_periodos WHERE phone = ? AND tipo = 'mes' AND substr(dia, 1, 4) = ? ORDER BY dia").bind(phone, dia.slice(0, 4)).all());
  return { ano: dia.slice(0, 4), meses: meses.map(m => ({ mes: nomeDoMes(m.dia), de: m.dia, resumo: m.texto, momentos_marcantes: json(m.momentos) || [] })) };
}

const numeros = t => (String(t).replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1').replace(/(\d),00(?!\d)/g, '$1').match(/\d+/g) || []).map(n => n.replace(/^0+(?=\d)/, ''));
/** Numeros do resumo que nao aparecem em nenhuma fonte: valor ou data inventada. De 1 a 9 passa, porque pode vir por extenso. */
export function semOrigem(texto, fontes) {
  const ha = new Set(numeros(JSON.stringify(fontes)));
  return [...new Set(numeros(texto))].filter(n => n.length > 1 && !ha.has(n));
}

/** O que vai na leitura do dono com a parte ligada. Dia que nenhuma semana pronta cobre vai tambem, ate 15 dias. */
export async function resumosNoTempo(db, phone, hoje) {
  const [linhas, periodos] = await Promise.all([
    db.prepare("SELECT tipo, dia, texto FROM manitinha_resumos WHERE phone = ? AND dia >= ? ORDER BY dia DESC LIMIT 60").bind(phone, somar(hoje, -45)).all(),
    db.prepare("SELECT tipo, dia, texto, momentos FROM manitinha_periodos WHERE phone = ? ORDER BY dia DESC LIMIT 20").bind(phone).all(),
  ]);
  const de = (l, tipo) => (l.results || []).filter(r => r.tipo === tipo), semanas = de(linhas, 'semana').slice(0, 4);
  const dias = de(linhas, 'dia').filter(d => d.dia >= somar(hoje, -7) || (d.dia >= somar(hoje, -15) && !semanas.some(s => d.dia >= s.dia && d.dia <= somar(s.dia, 6))));
  const meses = de(periodos, 'mes').slice(0, 3), ano = de(periodos, 'ano')[0];
  return {
    ...(dias.length ? { resumos_dos_dias: dias.map(r => ({ dia: r.dia, resumo: r.texto })) } : {}),
    ...(semanas.length ? { resumos_das_semanas: semanas.map(r => ({ semana_de: r.dia, resumo: r.texto })) } : {}),
    ...(meses.length ? { resumos_dos_meses: meses.map(r => ({ mes: nomeDoMes(r.dia), resumo: r.texto })) } : {}),
    ...(ano ? { resumo_do_ano: { ano: ano.dia.slice(0, 4), resumo: ano.texto } } : {}),
  };
}

/** Mes e ano para as buscas, no formato dos resumos. Os momentos marcantes vao junto do texto. */
export const COM_MOMENTOS = "texto || COALESCE(' Marcou: ' || (SELECT group_concat(value ->> 'dia' || ' ' || (value ->> 'texto'), '; ') FROM json_each(momentos)), '')";
export const periodosDe = (db, phone) => todos(db.prepare(`SELECT tipo, dia, ${COM_MOMENTOS} AS texto FROM manitinha_periodos WHERE phone = ? ORDER BY dia DESC LIMIT 200`).bind(phone).all());

export const CAMPOS_DO_TEMPO = {
  momentos_marcantes: { type: 'array', maxItems: 10, description: 'Só no trabalho resumo_do_mes', items: { type: 'object', required: ['dia', 'texto'], additionalProperties: false, properties: { dia: { type: 'string', description: 'AAAA-MM-DD, um dia daquele mês que está no que você leu' }, texto: { type: 'string', maxLength: 200 } } } },
  rever_lembrancas: { type: 'array', maxItems: 30, description: 'Só no trabalho resumo_do_dia: as de lembrancas que precisam de ajuste', items: { type: 'object', required: ['id'], additionalProperties: false, properties: { id: { type: 'string' }, importancia: { type: 'integer', minimum: 1, maximum: 5, description: '5 é o que muda a vida ou o trabalho dele; 1 é detalhe passageiro' }, repete: { type: 'string', description: 'id da outra que já diz o mesmo e deve ficar' } } } },
};
export const REVER = '7) rever_lembrancas: olhe as de lembrancas com nova: true. Dê a importancia de 1 a 5 e, se disser o mesmo que outra, mande repete com o id da que deve ficar, a mais completa. Só junte se for mesmo a mesma coisa; na dúvida, não junte. Nada a ajustar: []. ';
/** Os fatos dele, para rever no fim do dia. O particular nao entra. */
export async function lembrancasParaRever(db, dia) {
  const l = await todos(db.prepare("SELECT id, texto, importancia, aprendida_em FROM manitinha_lembrancas WHERE pessoa = (SELECT id FROM manitinha_pessoas WHERE dono = 1) AND alcance = 'dono' AND situacao = 'valendo' AND tipo <> 'instrucao' AND texto IS NOT NULL ORDER BY aprendida_em DESC LIMIT 200").all());
  let letras = 0;
  const de = inicioDo(dia) * 1000, lista = l.filter(x => (letras += x.texto.length + 90) < 14000).map(x => ({ id: x.id, o_que: x.texto, importancia: x.importancia, ...(Date.parse(x.aprendida_em) >= de ? { nova: true } : {}) }));
  return lista.some(x => x.nova) ? { lembrancas: lista } : {};
}
export const lerRever = v => (Array.isArray(v) ? v : []).slice(0, 30).filter(r => r?.id).map(r => ({ id: String(r.id).slice(0, 64), ...(Number(r.importancia) >= 1 ? { importancia: Math.min(5, Math.trunc(Number(r.importancia))) } : {}), ...(r.repete && r.repete !== r.id ? { repete: String(r.repete).slice(0, 64) } : {}) }));
