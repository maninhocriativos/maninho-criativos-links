// Vigias: "me avisa quando fulano pagar". Aqui so se liga e desliga. Quem confere e avisa e o CRM (functions/api/_lib/vigias.ts),
// e so para o dono: nenhuma vigia escreve para cliente.

import { McpError, oneOf } from './_shared.js';
import { crmDb, reais } from './crm.js';
import { conversaCerta } from './manitinha-sistema.js';

export const TIPOS_DE_VIGIA = { pagamento: 'pagamento', resposta: 'resposta', sem_resposta: 'ficar sem resposta' };
const DIAS = 14, MAX_DIAS = 90, MAX_LIGADAS = 20;
const recusa = (m, codigo = 'campo_invalido') => { throw new McpError(m, codigo); };
const br = iso => new Date(iso).toLocaleDateString('pt-BR', { timeZone: 'America/Manaus' });

export async function prepararVigia(env, d, pedido) {
  const tipo = oneOf(d.vigiar, Object.keys(TIPOS_DE_VIGIA), 'vigiar'), db = crmDb(env);
  const dias = d.dias ?? DIAS;
  if (!Number.isInteger(dias) || dias < 1 || dias > MAX_DIAS) recusa(`dias vai de 1 a ${MAX_DIAS}`);
  let alvo, titulo, minutos = null;
  if (tipo === 'pagamento') {
    const t = await db.prepare("SELECT id, client_name, description, amount, status FROM transactions WHERE id = ? AND type = 'entrada'").bind(String(d.id || '')).first();
    if (!t) recusa('Informe em id a cobrança, copiada de cobrancas. Se houver mais de uma em aberto, pergunte qual.', 'nao_encontrado');
    if (t.status === 'pago') recusa('Esta cobrança já está paga no CRM. Conte isso a ele.', 'ja_paga');
    if (t.status === 'cancelado') recusa('Esta cobrança está cancelada. Conte isso a ele.', 'cancelada');
    alvo = t.id; titulo = `${t.client_name || 'sem cliente'}, ${reais(t.amount)}, ${t.description}`.slice(0, 200);
  } else {
    const c = await conversaCerta(env, d.telefone);
    if (c.phone === pedido.phone) recusa('Esta é a conversa dele com você.');
    alvo = c.phone; titulo = c.nome || c.phone;
    if (tipo === 'sem_resposta') {
      minutos = d.minutos ?? 60;
      if (!Number.isInteger(minutos) || minutos < 5 || minutos > 1440) recusa('minutos vai de 5 a 1440');
    }
  }
  const { n } = await db.prepare("SELECT COUNT(*) AS n FROM manitinha_vigias WHERE situacao = 'ativa'").first();
  if (n >= MAX_LIGADAS) recusa(`Já há ${MAX_LIGADAS} vigias ligadas. Veja em vigias e encerre alguma antes.`, 'limite');
  const vale_ate = new Date(Date.now() + dias * 864e5).toISOString();
  return { title: `Vigiar ${TIPOS_DE_VIGIA[tipo]}: ${titulo}`.slice(0, 200), summary: 'Avisa só o Thiago, uma vez', preview: `Até ${br(vale_ate)}`, payload: { fazer: 'criar', tipo, alvo, titulo, minutos, vale_ate } };
}

export async function prepararFimDeVigia(env, d) {
  const v = await crmDb(env).prepare("SELECT id, tipo, titulo FROM manitinha_vigias WHERE id = ? AND situacao = 'ativa'").bind(String(d.id || '')).first();
  if (!v) recusa('Não há vigia ligada com esse id. Copie de manitinha_consultar vigias.', 'nao_encontrado');
  return { title: `Parar de vigiar ${TIPOS_DE_VIGIA[v.tipo]}: ${v.titulo}`.slice(0, 200), summary: 'Encerra a vigia', preview: v.titulo, payload: { fazer: 'encerrar', id: v.id, titulo: v.titulo } };
}

export async function mudarVigia(env, p) {
  const db = crmDb(env), agora = new Date().toISOString();
  if (p.fazer === 'encerrar') {
    const { meta } = await db.prepare("UPDATE manitinha_vigias SET situacao = 'encerrada', encerrada_em = ? WHERE id = ? AND situacao = 'ativa'").bind(agora, p.id).run();
    return meta?.changes ? `vigia encerrada: ${p.titulo}.` : 'essa vigia já tinha terminado.';
  }
  const { meta } = await db.prepare('INSERT OR IGNORE INTO manitinha_vigias (id, tipo, alvo, titulo, minutos, criado_em, vale_ate) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), p.tipo, p.alvo, p.titulo, p.minutos, agora, p.vale_ate).run();
  if (!meta?.changes) return `essa vigia já estava ligada: ${p.titulo}. Não criei outra.`;
  return `vigia ligada até ${br(p.vale_ate)}: ${TIPOS_DE_VIGIA[p.tipo]}, ${p.titulo}. O sistema avisa ele uma vez, no número de avisos.`;
}

export async function vigiasLigadas(env) {
  const { results } = await crmDb(env).prepare("SELECT id, tipo, titulo, minutos, criado_em, vale_ate FROM manitinha_vigias WHERE situacao = 'ativa' ORDER BY criado_em").all();
  if (!results?.length) return 'Nenhuma vigia ligada.';
  return JSON.stringify({ vigias: results.map(v => ({ id: v.id, vigia: TIPOS_DE_VIGIA[v.tipo], de: v.titulo, ...(v.minutos ? { minutos: v.minutos } : {}), pedida_em: br(v.criado_em), vale_ate: br(v.vale_ate) })) }, null, 1);
}
