// Ela acorda o dono de verdade (pedido dele em 2026-12-31): antes saiam tres frases prontas e um cartao do dia.
// Quem abre o pedido na hora combinada, repete e tem a reserva e o CRM (functions/api/_lib/rotinaDoDono.ts).

import { McpError } from './_shared.js';

const json = t => { try { return JSON.parse(t); } catch { return null; } };
export const ehDespertar = iniciativa => (typeof iniciativa === 'string' ? json(iniciativa) : iniciativa)?.tipo === 'acordar';

/** Como ela o chama. Vale mais que a regra geral de puxar assunto. */
export function comoAcordar({ chamada = 1, no_maximo: maximo = 6, ja_esta_de_pe: dePe }) {
  if (dePe) return 'É de manhã e o Thiago já está de pé: ele escreveu há pouco. Dê bom dia do seu jeito, continuando o que vocês falaram, e conte o que mais importa em iniciativa.o_dia_dele, em poucas frases. Não mande a lista inteira.';
  const ultima = chamada >= maximo;
  return 'É hora de acordar o Thiago, e quem acorda é você. Ele não quer lembrete pronto: quer você chamando por ele, como quem está do lado da cama. '
    + 'Escreva algo que só faria sentido hoje: o que vocês viveram ontem, a hora em que ele foi dormir, o dia da semana, algo bom ou importante que o espera em iniciativa.o_dia_dele. '
    + (chamada === 1 ? 'Primeira chamada: carinhosa, curta, e com uma pergunta que ele responda ainda deitado. '
      : `Esta é a chamada ${chamada}: ele ainda não respondeu. Mude de jeito: brinque, provoque, faça um drama, conte uma coisa do dia que o faça levantar. Duas ou três mensagens bem curtas tocam mais que uma. `)
    + 'Não repita nem imite o que está em iniciativa.como_voce_ja_o_acordou. '
    + 'Se sua_voz deixar, mande em fala: a sua voz acorda melhor que texto. '
    + 'Não mande a lista do dia agora: isso você conta quando ele responder. Não diga que é lembrete, alarme ou automático, nem peça desculpa por insistir. '
    + (ultima ? 'É a última chamada de hoje: diga do seu jeito que ele levanta quando quiser e que você está aqui.'
      : `Você decide em quanto tempo chama de novo, se ele não responder: preencha chamar_de_novo_min, de 3 a 30.${chamada > 2 ? ' Se achar melhor deixar ele dormir, use 0, ou ficar_quieta.' : ''}`);
}

/** Ele respondeu ao despertar e ela ainda nao falou com ele depois disso: e a hora de contar o dia. */
export async function acabouDeAcordar(db, pedido) {
  const r = await db.prepare(
    `SELECT iniciativa, criado_em FROM manitinha_pedidos p WHERE phone = ?1 AND iniciativa ->> '$.tipo' = 'acordar' AND situacao = 'enviada' AND criado_em > ?2
      AND NOT EXISTS (SELECT 1 FROM manitinha_pedidos r WHERE r.phone = ?1 AND r.iniciativa IS NULL AND r.situacao = 'enviada' AND r.criado_em > p.criado_em)
      ORDER BY criado_em DESC LIMIT 1`
  ).bind(pedido.phone, new Date(Date.now() - 6 * 3600000).toISOString()).first();
  return r ? json(r.iniciativa) : null;
}
export const aoAcordar = despertar => ({
  ele_acordou: {
    orientacao: 'Você o acordou e ele respondeu agora. Primeiro responda ao que ele disse. Depois conte o dia dele com as suas palavras, em conversa, só o que importa: compromisso com hora, quem espera por ele, dinheiro de hoje. Não copie a lista nem mande cartão; ofereça o resto. Se já faz tempo que ela foi feita, confira com a consulta meu_dia. Se ele pediu mais um tempo na cama, não conte nada: combine e preencha chamar_de_novo_min com os minutos, que você o chama de novo de verdade.',
    dia_dele: despertar.o_dia_dele || '',
  },
});

export const CAMPO_DESPERTAR = {
  chamar_de_novo_min: { type: 'integer', minimum: 0, maximum: 60, description: 'Só ao acordar o Thiago (iniciativa acordar, ou quando a leitura trouxe ele_acordou e ele pediu mais um tempo): em quantos minutos você o chama de novo se ele não responder. 0: não insiste mais. Em outra hora do dia, use agenda' },
};

/** Confere a entrega. Devolve o que vai nas anotacoes. */
export async function lerDespertar(db, pedido, args, { calada }) {
  const assunto = pedido?.do_dono ? json(pedido.iniciativa) : null, acordando = ehDespertar(assunto);
  if (acordando && calada && (assunto.chamada || 1) < 3) throw new McpError('Campo inválido: o Thiago conta com você para acordar. Escreva para ele com a ação responder.', 'campo_invalido');
  const veio = args.chamar_de_novo_min;
  if (veio === undefined || veio === null) return {};
  const n = Math.trunc(Number(veio));
  if (!Number.isFinite(n) || n < 0 || n > 60) throw new McpError('Campo inválido: chamar_de_novo_min vai de 0 a 60', 'campo_invalido');
  if (!acordando && !(pedido?.do_dono && !assunto && await acabouDeAcordar(db, pedido))) throw new McpError('Campo inválido: chamar_de_novo_min só vale de manhã, quando você acorda o Thiago. Para lembrar em outra hora, use agenda com quando.', 'campo_invalido');
  // Nas duas primeiras ela nao desiste: sem o campo, o CRM usa o intervalo padrao.
  if (acordando && n === 0 && (assunto.chamada || 1) < 3) return {};
  return { chamar_de_novo_min: n };
}
