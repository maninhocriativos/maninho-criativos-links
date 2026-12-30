// Cobrança automática do CRM vista pelo assistente: lembretes, atrasados com
// multa e juros, e a chave de cada cliente. Quem cria a próxima mensalidade,
// envia e dá baixa é o próprio CRM. A chave geral e o modo de teste só mudam na
// tela do CRM.

import { manausToday, McpError } from './_shared.js';
import { calcularAtraso, lerConfigCobranca } from './cobranca.js';
import { crmDb, reais, tabela } from './crm.js';

const dataBr = iso => (iso ? iso.split('-').reverse().join('/') : 'a combinar');
const hora = iso => (iso ? new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Manaus', dateStyle: 'short', timeStyle: 'short' }) : '');

export async function lerConfig(env) {
  const linha = await crmDb(env).prepare(`SELECT value FROM settings WHERE key = 'company' LIMIT 1`).first();
  return lerConfigCobranca(linha ? JSON.parse(linha.value) : null);
}

// Quanto a cobrança vale em uma data, com os percentuais do cliente ou o padrão.
export async function valorEm(env, cobranca, cliente, dia = manausToday()) {
  const c = await lerConfig(env);
  return calcularAtraso(cobranca.amount, cobranca.due_date, dia, cliente?.late_fee_percent ?? c.multa, cliente?.late_interest_percent ?? c.juros);
}

const estado = c => (!c.ligada ? 'DESLIGADA: nenhum lembrete sai' : c.teste ? 'em MODO DE TESTE: os lembretes vão só para o proprietário' : `ligada, às ${c.horarios.join(', ')} do dia do vencimento${c.diasAntes ? `, mais um aviso ${c.diasAntes} dia(s) antes` : ''}${c.diasDepois ? ` e um ${c.diasDepois} dia(s) depois, se não pagar` : ''}`);

export async function listarLembretes(env) {
  const db = crmDb(env), hoje = manausToday();
  const ate = new Date(Date.parse(`${hoje}T12:00:00Z`) + 31 * 864e5).toISOString().slice(0, 10);
  const [config, programados, feitos, pausadas] = await Promise.all([
    lerConfig(env),
    db.prepare(
      `SELECT t.description, t.amount, t.due_date, c.name FROM transactions t JOIN clients c ON c.id = t.client_id
        WHERE t.type = 'entrada' AND t.status IN ('pendente', 'atrasado') AND c.billing_auto = 1 AND t.due_date BETWEEN ? AND ? ORDER BY t.due_date LIMIT 100`
    ).bind(hoje, ate).all(),
    db.prepare(
      `SELECT id, client_name, scheduled_at, sent_at, status, error FROM whatsapp_schedule WHERE created_by = 'cobranca' ORDER BY created_at DESC LIMIT 60`
    ).all(),
    db.prepare("SELECT DISTINCT t.id, t.description, t.client_name, t.amount FROM cobranca_pausas p JOIN transactions t ON t.id = p.transaction_id WHERE p.encerrada_em IS NULL AND t.status IN ('pendente', 'atrasado') LIMIT 30").all().catch(() => ({ results: [] })),
  ]);
  return `## Lembretes de cobrança do CRM
_Cobrança automática ${estado(config)}. Antes de cada envio o CRM confere se já foi pago._

**Programados até ${dataBr(ate)}**

${programados.results.length ? tabela(programados.results, [
    ['Cliente', l => l.name], ['Cobrança', l => l.description], ['Valor', l => reais(l.amount)],
    ['Dia', l => dataBr(l.due_date)], ['Horários', () => config.horarios.join(', ')],
  ]) : '_Nenhum: não há cobrança em aberto, neste período, de cliente com a cobrança automática ligada._'}

${pausadas.results.length ? `**Pausados: o cliente mandou comprovante e falta conferir se caiu**

${tabela(pausadas.results, [['Cliente', l => l.client_name], ['Cobrança', l => l.description], ['Valor', l => reais(l.amount)], ['id', l => l.id]])}

` : ''}**Últimos**

${feitos.results.length ? tabela(feitos.results, [
    ['Cliente', l => l.client_name], ['Lembrete', l => (/-(antes|depois)$/.test(l.id) ? `${l.id.split('-').at(-1)} do vencimento` : `${l.id.slice(-1)}º`)], ['Horário', l => hora(l.sent_at || l.scheduled_at)],
    ['Situação', l => l.status], ['Motivo', l => l.error],
  ]) : '_Nenhum lembrete automático ainda._'}`;
}

export async function listarAtrasados(env) {
  const db = crmDb(env), hoje = manausToday();
  const [config, { results }] = await Promise.all([
    lerConfig(env),
    db.prepare(
      `SELECT t.id, t.description, t.amount, t.due_date, COALESCE(c.name, t.client_name) AS nome, c.late_fee_percent, c.late_interest_percent
         FROM transactions t LEFT JOIN clients c ON c.id = t.client_id
        WHERE t.type = 'entrada' AND t.status IN ('pendente', 'atrasado') AND t.due_date < ? ORDER BY t.due_date LIMIT 200`
    ).bind(hoje).all(),
  ]);
  const linhas = results.map(l => ({ ...l, a: calcularAtraso(l.amount, l.due_date, hoje, l.late_fee_percent ?? config.multa, l.late_interest_percent ?? config.juros) }));
  const soma = campo => reais(linhas.reduce((s, l) => s + Math.round(l.a[campo] * 100), 0) / 100);
  if (!linhas.length) return `Nenhuma cobrança do CRM está atrasada em ${dataBr(hoje)}.`;
  return `## Cobranças atrasadas do CRM em ${dataBr(hoje)}
_Multa uma vez e juros por dia, sobre o valor original. ${config.ligada && config.diasDepois ? `Quem tem a cobrança automática recebe um aviso ${config.diasDepois} dia(s) depois do vencimento, e só.` : 'Nenhuma mensagem de atraso sai sozinha.'}_

**${linhas.length} atrasada(s): original ${soma('original')}, total com multa e juros ${soma('total')}**

${tabela(linhas, [
    ['Cliente', l => l.nome || '(sem cliente)'], ['Cobrança', l => l.description], ['Venceu em', l => dataBr(l.due_date)], ['Dias', l => l.a.dias],
    ['Original', l => reais(l.a.original)], ['Multa', l => reais(l.a.multa)], ['Juros', l => reais(l.a.juros)], ['Total hoje', l => reais(l.a.total)], ['id', l => l.id],
  ])}`;
}

// ── ligar ou desligar por cliente ──

const CAMPOS = [['ligar', 'billing_auto', 'Cobrança automática'], ['multa', 'late_fee_percent', 'Multa por atraso (%)'], ['juros', 'late_interest_percent', 'Juros ao mês (%)']];
const LIMITES = { multa: 20, juros: 10 };

export async function prepararAutomatica(env, args) {
  const id = String(args.cliente_id || '').trim().toLowerCase();
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new McpError('Informe o cliente_id como aparece em crm_listar_clientes', 'campo_invalido');
  const cliente = await crmDb(env).prepare('SELECT id, name, whatsapp, phone, billing_auto, late_fee_percent, late_interest_percent FROM clients WHERE id = ?').bind(id).first();
  if (!cliente) throw new McpError('Cliente não encontrado no CRM. Veja crm_listar_clientes.', 'nao_encontrado');
  const mudar = {};
  for (const [arg, coluna] of CAMPOS) {
    const v = args[arg];
    if (v === undefined || v === null || v === '') continue;
    if (arg === 'ligar' ? typeof v !== 'boolean' : !(typeof v === 'number' && v >= 0 && v <= LIMITES[arg])) {
      throw new McpError(arg === 'ligar' ? 'ligar deve ser true ou false' : `${arg} vai de 0 a ${LIMITES[arg]}`, 'campo_invalido');
    }
    const novo = arg === 'ligar' ? Number(v) : v;
    if (novo !== cliente[coluna]) mudar[coluna] = novo;
  }
  if (!Object.keys(mudar).length) throw new McpError('Nada mudaria na cobrança deste cliente', 'sem_mudanca');
  if (mudar.billing_auto === 1 && String(cliente.whatsapp || cliente.phone || '').replace(/\D/g, '').length < 10) {
    throw new McpError(`${cliente.name} está sem um WhatsApp válido no cadastro do CRM`, 'sem_whatsapp');
  }
  const config = await lerConfig(env);
  const ver = (coluna, v) => (coluna === 'billing_auto' ? (v ? 'ligada' : 'desligada') : v === null ? 'padrão' : String(v).replace('.', ','));
  return {
    title: `CRM: cobrança automática de ${cliente.name}`.slice(0, 200),
    summary: mudar.billing_auto === 1 ? 'O CRM passa a criar a próxima mensalidade e a mandar lembretes de verdade: antes, no dia e depois do vencimento, se não pagar.' : 'Muda a cobrança automática só deste cliente.',
    preview: `Cliente: ${cliente.name}\n${CAMPOS.filter(([, c]) => c in mudar).map(([, c, r]) => `${r}: ${ver(c, mudar[c])}  (era ${ver(c, cliente[c])})`).join('\n')}\nChave geral: ${estado(config)}`,
    payload: { id, nome: cliente.name, mudar },
  };
}

export async function mudarAutomaticaCrm(env, p) {
  const db = crmDb(env), campos = CAMPOS.map(c => c[1]).filter(c => c in p.mudar);
  const linha = await db.prepare(`UPDATE clients SET ${campos.map(c => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ? RETURNING id`)
    .bind(...campos.map(c => p.mudar[c]), new Date().toISOString(), p.id).first();
  if (!linha) throw new Error('O cliente não existe mais no CRM.');
  await db.prepare(
    `INSERT INTO audit_logs (id, user_id, action, entity, entity_id, metadata, ip_address, user_agent, created_at)
     VALUES (?, NULL, 'update', 'client', ?, ?, NULL, 'maninho-mcp', datetime('now'))`
  ).bind(crypto.randomUUID(), p.id, JSON.stringify({ via: 'assistente MCP', cobranca: p.mudar })).run();
  return `Cobrança automática de ${p.nome} atualizada${'billing_auto' in p.mudar ? `: ${p.mudar.billing_auto ? 'ligada' : 'desligada'}` : ''}.`;
}

export const COBRANCA_READ_TOOLS = [
  {
    name: 'crm_listar_lembretes',
    title: 'CRM: lembretes de cobrança',
    description: '[CRM] Lembretes automáticos de cobrança: se a cobrança automática está ligada, desligada ou em teste, o que está programado para os próximos 31 dias e o que já foi enviado ou não saiu, com o motivo.',
    inputSchema: { type: 'object', properties: {} },
    handler: listarLembretes,
  },
  {
    name: 'crm_listar_atrasados',
    title: 'CRM: atrasados com multa e juros',
    description: '[CRM] Quem está com cobrança vencida, há quantos dias, e quanto deve hoje: valor original, multa, juros e total.',
    inputSchema: { type: 'object', properties: {} },
    handler: listarAtrasados,
  },
];
