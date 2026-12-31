// Post com hora marcada e lembrete pausado por comprovante. O dono aprova agora; quem publica na hora e o CRM
// (functions/api/_lib/publicacoes.ts), com o mesmo id no Hub, uma unica vez.

import { McpError, requireText } from './_shared.js';
import { crmDb, reais } from './crm.js';

const recusa = (mensagem, codigo = 'campo_invalido') => { throw new McpError(mensagem, codigo); };
const MIN = 60e3;
const local = ms => new Date(ms - 240 * MIN).toISOString().slice(0, 16);
const dizer = ms => `${new Date(ms).toLocaleDateString('pt-BR', { timeZone: 'America/Manaus', weekday: 'long', day: '2-digit', month: '2-digit' })}, às ${local(ms).slice(11)}`;

/** 'facebook/x' e a Pagina ligada ao perfil x; sem isso, e o Instagram. */
export const naPagina = perfil => (String(perfil).startsWith('facebook/') ? `na Página ${{ maninhocriativos: 'Maninho Criativos', manitinhaa: 'Manitinha' }[perfil.slice(9)] || perfil.slice(9)}` : `no @${perfil}`);

/** Vazio: publica na hora. */
export function horaDoPost(valor, agora = Date.now()) {
  if (valor === undefined || valor === null || valor === '') return null;
  const v = String(valor).trim().replace(' ', 'T'), ms = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(v) ? Date.parse(`${v}:00-04:00`) : NaN;
  if (!Number.isFinite(ms) || local(ms) !== v) recusa('publicar_em deve ser AAAA-MM-DDTHH:MM, em Manaus');
  if (ms < agora + 5 * MIN) recusa('publicar_em tem de ser pelo menos 5 minutos à frente. Para sair já, mande sem ele.');
  if (ms > agora + 30 * 864e5) recusa('Só dá para agendar até 30 dias à frente.');
  return { utc: new Date(ms).toISOString(), dito: dizer(ms) };
}

export async function guardarPost(env, { id, perfil, formato, quando, descricao, legenda, url, chave, fotos, video, collab, ia }) {
  if (Date.parse(quando) <= Date.now()) throw new Error('A hora marcada já passou. Nada foi agendado: prepare de novo com outra hora ou sem ela.');
  await crmDb(env).prepare('INSERT INTO manitinha_posts (id, perfil, formato, descricao, dados, quando, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, perfil, formato, descricao || '', JSON.stringify({ legenda, url, chave, fotos, formato, video, collab, ia }), quando, new Date().toISOString()).run();
  return `Agendado para ${dizer(Date.parse(quando))}, ${naPagina(perfil)}. O sistema publica sozinho e avisa quando estiver no ar.`;
}

export async function prepararDesmarcar(env, d) {
  const p = await crmDb(env).prepare("SELECT id, perfil, formato, descricao, quando FROM manitinha_posts WHERE id = ? AND situacao = 'agendado'").bind(requireText(d.id, 'id', { max: 64 })).first();
  if (!p) recusa('Não há post marcado com esse id. Veja em posts_agendados.', 'nao_encontrado');
  return { title: `Desmarcar ${p.formato} ${naPagina(p.perfil)}`, summary: 'Não será publicado.', preview: `Era para sair em: ${dizer(Date.parse(p.quando))}\n${p.descricao}`, payload: { id: p.id } };
}
export async function desmarcarPost(env, { id }) {
  const { meta } = await crmDb(env).prepare("UPDATE manitinha_posts SET situacao = 'cancelado' WHERE id = ? AND situacao = 'agendado'").bind(id).run();
  if (!meta?.changes) throw new Error('O post já saiu ou já foi desmarcado.');
  return 'Post desmarcado. Não será publicado.';
}

/** O dono conferiu e o dinheiro nao caiu: os lembretes automaticos voltam. */
export async function prepararRetomada(env, d) {
  const t = await crmDb(env).prepare(
    "SELECT t.id, t.description, t.client_name, t.amount FROM transactions t WHERE t.id = ? AND t.status IN ('pendente', 'atrasado') AND EXISTS (SELECT 1 FROM cobranca_pausas p WHERE p.transaction_id = t.id AND p.encerrada_em IS NULL)"
  ).bind(requireText(d.id, 'id', { max: 64 })).first();
  if (!t) recusa('Os lembretes desta cobrança não estão pausados. Veja em cobranca_automatica.', 'nao_encontrado');
  return { title: `Voltar com os lembretes de ${t.client_name || 'cobrança'}`, summary: 'A cobrança volta a ser lembrada sozinha.', preview: `Cobrança: ${t.description}\nValor: ${reais(t.amount)}\nMotivo: o dinheiro do comprovante não caiu`, payload: { id: t.id, nome: t.client_name || 'cliente' } };
}
export async function retomarLembretes(env, { id, nome }) {
  const { meta } = await crmDb(env).prepare('UPDATE cobranca_pausas SET encerrada_em = ? WHERE transaction_id = ? AND encerrada_em IS NULL').bind(new Date().toISOString(), id).run();
  if (!meta?.changes) throw new Error('Os lembretes já tinham voltado.');
  return `Lembretes de ${nome} de volta, se a cobrança automática dessa pessoa estiver ligada.`;
}
