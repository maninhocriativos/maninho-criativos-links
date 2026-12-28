// O que a Manitinha aprende com o dono e as reunioes que ela marca. Mesmo contrato de crm-escrita.js:
// preparar* confere e devolve a previa; o executor so roda depois do "sim".
//
// Daqui nada fala com o Google: a reuniao entra em `reunioes`, e o CRM, que guarda o acesso, marca
// no Google Agenda e manda o link (functions/api/_lib/reunioes.ts, no CRM).

import { McpError, requireText } from './_shared.js';
import { acharConversa, crmDb } from './crm.js';

const recusa = (mensagem, codigo = 'campo_invalido') => { throw new McpError(mensagem, codigo); };
const HORA = 3600e3;
const local = ms => new Date(ms - 4 * HORA).toISOString().slice(0, 16);
const dizer = utc => { const l = local(Date.parse(utc)); return `${l.slice(8, 10)}/${l.slice(5, 7)} às ${l.slice(11)}`; };
const primeiro = nome => (nome && !/\d{4}/.test(nome) ? ` ${nome.trim().split(/\s+/)[0]}` : '');
// Copias de textoDoConvite e textoDoCancelamento do CRM. Mudou la? Mude aqui: e o que o dono confirma.
const convite = r => `Oi${primeiro(r.nome)}! Sua reunião com a Maninho ficou marcada para ${dizer(r.inicio)}, horário de Manaus. O link para entrar é este: (link do Meet)`;
const cancelamento = r => `Oi${primeiro(r.nome)}! A reunião de ${dizer(r.inicio)} com a Maninho foi cancelada. Se quiser, me diz outro horário bom pra você.`;
const lerJson = t => { try { return t ? JSON.parse(t) : null; } catch { return null; } };

// ── aprender ──

export async function prepararEnsino(env, args) {
  const pergunta = requireText(args.pergunta, 'pergunta', { max: 300 });
  const resposta = requireText(args.resposta, 'resposta', { max: 800 });
  const id = requireText(args.duvida_id, 'duvida_id', { max: 64, required: false }) || crypto.randomUUID();
  return {
    title: 'Guardar para usar com os clientes', summary: 'Vale para todas as conversas.',
    preview: `Quando perguntarem: ${pergunta}\nEu respondo: ${resposta}`,
    payload: { id, pergunta, resposta },
  };
}

export async function guardarEnsino(env, p) {
  const t = new Date().toISOString();
  await crmDb(env).prepare(
    `INSERT INTO manitinha_aprendizados (id, pergunta, resposta, situacao, criado_em, atualizado_em) VALUES (?1, ?2, ?3, 'ensinado', ?4, ?4)
     ON CONFLICT(id) DO UPDATE SET pergunta = excluded.pergunta, resposta = excluded.resposta, situacao = 'ensinado', atualizado_em = excluded.atualizado_em`
  ).bind(p.id, p.pergunta, p.resposta, t).run();
  return 'Aprendido. Já vale na próxima conversa.';
}

/** Vai junto das informacoes da empresa. */
export async function ensinamentos(db) {
  const { results } = await db.prepare("SELECT pergunta, resposta FROM manitinha_aprendizados WHERE situacao = 'ensinado' ORDER BY atualizado_em DESC LIMIT 80").all();
  return results?.length ? `\n\nO que o Thiago já te ensinou:\n${results.map(r => `- ${r.pergunta} → ${r.resposta}`).join('\n')}` : '';
}

// ── agenda do Google ──

export async function agendaGoogle(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings WHERE key IN ('google_conta', 'google_agenda')").all();
  const valor = k => lerJson(results?.find(r => r.key === k)?.value);
  const conta = valor('google_conta'), copia = valor('google_agenda');
  // Copia velha nao serve para oferecer horario.
  const fresca = copia && Date.parse(copia.em) > Date.now() - HORA;
  return { ligada: Boolean(conta) && !conta.erro, eventos: fresca ? copia.eventos || [] : null };
}

const cruza = (a, inicio, fim) => Date.parse(a.inicio) < fim && Date.parse(a.fim) > inicio;
const reunioesAbertas = async db => (await db.prepare("SELECT id, titulo, inicio, fim, nome FROM reunioes WHERE situacao IN ('a_marcar', 'marcada') AND fim > ? ORDER BY inicio LIMIT 50").bind(new Date().toISOString()).all()).results || [];

/** Ate 6 horarios livres nos proximos dias uteis, sem dizer o que ocupa os outros. */
export function horariosLivres(ocupados, agora) {
  const livres = [];
  const hoje = Date.parse(`${local(agora).slice(0, 10)}T00:00:00-04:00`);
  for (let d = 0; d < 7 && livres.length < 6; d++) {
    const dia = hoje + d * 24 * HORA, semana = new Date(dia - 4 * HORA).getUTCDay();
    if (semana === 0 || semana === 6) continue;
    let n = 0;
    for (const h of [9, 10, 11, 14, 15, 16]) {
      const inicio = dia + h * HORA;
      if (n >= 2 || inicio < agora + 3 * HORA || ocupados.some(o => cruza(o, inicio, inicio + HORA))) continue;
      livres.push(local(inicio)); n++;
    }
  }
  return livres.slice(0, 6);
}

export async function agendaParaPedido(db, doDono) {
  const g = await agendaGoogle(db);
  if (!g.ligada) return doDono ? { google_agenda: 'não conectada' } : {};
  const nossas = await reunioesAbertas(db);
  const livres = g.eventos ? { horarios_livres_para_reuniao: horariosLivres([...g.eventos, ...nossas], Date.now()) } : {};
  return doDono ? {
    google_agenda: (g.eventos || []).map(e => ({ titulo: e.titulo, inicio: local(Date.parse(e.inicio)), fim: local(Date.parse(e.fim)) })),
    reunioes: nossas.map(r => ({ id: r.id, titulo: r.titulo, com: r.nome, inicio: local(Date.parse(r.inicio)) })), ...livres,
  } : livres;
}

export async function prepararReuniao(env, args) {
  const db = crmDb(env);
  const g = await agendaGoogle(db);
  if (!g.ligada) recusa('A Google Agenda não está conectada. Ele conecta em Assistente Claude, Manitinha.', 'sem_google');
  const quando = String(args.inicio || '');
  const inicio = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(quando) ? Date.parse(`${quando}:00-04:00`) : NaN;
  if (!Number.isFinite(inicio) || local(inicio) !== quando) recusa('inicio deve ser AAAA-MM-DDTHH:MM, em Manaus');
  if (inicio < Date.now() + 5 * 60e3) recusa('Esse horário já passou ou está em cima da hora');
  if (inicio > Date.now() + 180 * 24 * HORA) recusa('Longe demais: marque até seis meses à frente');
  const minutos = args.duracao_min === undefined ? 60 : Number(args.duracao_min);
  if (!Number.isInteger(minutos) || minutos < 15 || minutos > 240) recusa('duracao_min deve ficar entre 15 e 240');
  const fim = inicio + minutos * 60e3;
  let pessoa = { phone: null, nome: null };
  const sugestaoId = requireText(args.sugestao_id, 'sugestao_id', { max: 64, required: false });
  if (sugestaoId) {
    const s = await db.prepare("SELECT phone, nome FROM secretaria_itens WHERE id = ? AND situacao = 'sugerido'").bind(sugestaoId).first();
    if (!s) recusa('Esse pedido de agenda já foi resolvido', 'nao_encontrado');
    // Quem recebe o link e quem pediu, nunca outro numero.
    pessoa = { phone: s.phone, nome: s.nome };
  } else if (args.telefone) {
    const c = await acharConversa(env, args.telefone);
    pessoa = { phone: c.phone, nome: c.nome || args.nome || null };
  }
  if (pessoa.phone?.includes('@')) recusa('Reunião com grupo ainda não dá');
  const junto = [...(g.eventos || []), ...await reunioesAbertas(db)].find(o => cruza(o, inicio, fim));
  if (junto) recusa(`Já tem "${junto.titulo}" nesse horário (${dizer(junto.inicio)}). Combine outro com ele.`, 'ocupado');
  const r = {
    id: crypto.randomUUID(), titulo: requireText(args.titulo, 'titulo', { max: 120, required: false }) || `Reunião com ${pessoa.nome || 'cliente'}`.slice(0, 120),
    inicio: new Date(inicio).toISOString(), fim: new Date(fim).toISOString(), ...pessoa, item_id: sugestaoId || null,
  };
  return {
    title: `Marcar reunião: ${r.titulo}`.slice(0, 200), summary: 'Cria no Google Agenda, com Meet.',
    preview: `Quando: ${dizer(r.inicio)}, ${minutos} minutos\n${r.phone ? `Com: ${r.nome || ''} (${r.phone})\nA pessoa recebe: "${convite(r)}"` : 'Ninguém mais recebe o link, só você'}`,
    payload: r,
  };
}

export async function marcarReuniao(env, r) {
  if (Date.parse(r.inicio) <= Date.now()) throw new Error('Esse horário já passou');
  const t = new Date().toISOString();
  await crmDb(env).prepare('INSERT INTO reunioes (id, titulo, inicio, fim, phone, nome, item_id, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(r.id, r.titulo, r.inicio, r.fim, r.phone, r.nome, r.item_id, t, t).run();
  return `Reunião anotada para ${dizer(r.inicio)}. O CRM está marcando no Google e o link chega em um ou dois minutos.`;
}

export async function prepararCancelarReuniao(env, args) {
  const r = await crmDb(env).prepare("SELECT id, titulo, inicio, phone, nome FROM reunioes WHERE id = ? AND situacao = 'marcada' AND fim > ?").bind(String(args.id || ''), new Date().toISOString()).first();
  if (!r) recusa('Não achei essa reunião entre as marcadas por aqui. As outras ele cancela no Google Agenda.', 'nao_encontrado');
  return {
    title: `Cancelar reunião: ${r.titulo}`.slice(0, 200), summary: 'Apaga do Google Agenda.',
    preview: `Era: ${dizer(r.inicio)}\n${r.phone ? `A pessoa recebe: "${cancelamento(r)}"` : 'Ninguém é avisado'}`,
    payload: { id: r.id },
  };
}

export async function cancelarReuniao(env, p) {
  const { meta } = await crmDb(env).prepare("UPDATE reunioes SET situacao = 'a_cancelar', tentativas = 0, tentou_em = NULL, atualizado_em = ? WHERE id = ? AND situacao = 'marcada'").bind(new Date().toISOString(), p.id).run();
  if (!meta?.changes) throw new Error('Essa reunião já mudou de situação');
  return 'Cancelamento anotado. O CRM apaga do Google em um ou dois minutos.';
}
