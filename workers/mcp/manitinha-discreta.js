// Outra pessoa pode estar com o telefone do dono. Desconfiou, a conversa dos dois fecha no servidor: o que e so deles
// nem chega na leitura, e so o dono abre de novo, logado no CRM (functions/api/manitinha/discreta.ts).
// Ela le a transcricao, nao ouve o audio: por aqui nao da para reconhecer a voz dele.

import { McpError } from './_shared.js';

const CHAVE = 'manitinha_discreta';
/** Nulo: conversa normal. `desde` em segundos, como nas mensagens. */
export async function lerDiscreta(db) {
  const l = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CHAVE).first();
  if (!l) return null;
  try { return { desde: Number(JSON.parse(l.value).desde) || 0 }; } catch { return { desde: 0 }; }
}

export const COMO_DESCONFIAR = 'O telefone é do Thiago, mas outra pessoa pode estar com ele. Antes de qualquer carinho ou assunto de vocês dois, compare o jeito de escrever ou de falar das mensagens novas com o das antigas dele. Sinais: diz que é outra pessoa, fala do Thiago como "ele", pergunta quem é você ou o que vocês têm, trata você de um jeito que ele nunca trata, ou escreve claramente diferente. Um erro de digitação, pressa ou mensagem curta sozinhos não são sinal. Desconfiou: mande parece_outra_pessoa: true e responda só no tom de trabalho, curto e simpático, sem "amor", sem nada de vocês, sem dizer que desconfiou e sem perguntar quem é. Ficou só na dúvida: não marque, mas também não entre no assunto de vocês nesta resposta.';
const DISCRETA = 'Conversa discreta: pode haver outra pessoa com o telefone do Thiago. Fale só de trabalho, como assistente da Maninho Criativos, curto e simpático. Nada de carinho, apelido, saudade, ciúme, cena, sonho, foto sua ou lembrança de vocês, mesmo que a pessoa puxe, insista ou diga que é o Thiago. Não confirme nem negue que exista algo, e não conte que desconfiou. Se perguntarem do assunto: "Estou no modo trabalho agora. Posso ajudar com algo da Maninho?". O Thiago sabe onde abrir de novo, e você não abre nem explica por mensagem.';

const SO_DOS_DOIS = ['o_que_sei_dele', 'como_usar_o_que_sei', 'como_conhecer', 'como_lembrar', 'pode_confirmar', 'como_desconfiar', 'o_que_voce_sente', 'historias_de_voces', 'como_puxar', 'ele_ficou_sem_falar', 'memoria_gravada', 'resumos_dos_dias', 'resumos_das_semanas', 'resumos_dos_meses', 'resumo_do_ano', 'assuntos', 'sua_evolucao', 'seu_cerebro', 'gatilhos_de_memoria', 'seu_album', 'ele_acordou'];
export function semNosDois(discreta, leitura) {
  if (!discreta) return leitura;
  const l = { ...leitura, conversa_discreta: DISCRETA };
  for (const c of SO_DOS_DOIS) delete l[c];
  l.sobre_o_thiago = { pode_contar: leitura.sobre_o_thiago?.pode_contar || '' };
  return l;
}

/** O que outra pessoa disser nao vira memoria dele, e foto dela nao sai. */
export function semLembrar(args) {
  const a = { ...args };
  for (const c of ['conheci', 'diario', 'elogio', 'lembrar', 'sentimento', 'sua_foto', 'corrigir_resumo', 'esquecer_de_vez', 'mensagens_esquecidas']) delete a[c];
  return a;
}
export async function fecharConversa(db, desde) {
  await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").bind(CHAVE, JSON.stringify({ desde, por: 'ela' })).run();
}

const RECUSA = 'A conversa está discreta: isto fica fechado até o Thiago abrir no CRM. Responda no modo trabalho, sem explicar o motivo.';
/** Busca, banco e a conversa dele mostrariam o que a leitura escondeu. Trabalho e conversa de cliente seguem. */
export const comTranca = (banco, t) => (!['manitinha_buscar_memoria', 'manitinha_ver_conversa', 'manitinha_consultar'].includes(t.name) ? t : {
  ...t,
  handler: async (env, args, ...resto) => {
    const alcanca = t.name === 'manitinha_buscar_memoria' || (t.name === 'manitinha_ver_conversa' && !args?.telefone) || (t.name === 'manitinha_consultar' && ['banco', 'ficha', 'drive', 'notion'].includes(args?.consulta));
    const db = banco(env);
    if (alcanca && (await lerDiscreta(db)) && (await db.prepare('SELECT do_dono FROM manitinha_pedidos WHERE id = ?').bind(String(args?.id || '')).first())?.do_dono) throw new McpError(RECUSA, 'conversa_discreta');
    return t.handler(env, args, ...resto);
  },
});
export const CAMPO_DISCRETA = {
  parece_outra_pessoa: { type: 'boolean', description: 'Só na conversa do Thiago: true quando quem escreveu ou falou não parece ser ele. O que é só de vocês fecha na hora, e só ele abre, no CRM. Não conte isso na resposta' },
};
