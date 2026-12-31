// O que o assistente pode mudar no CRM. Cada ação tem duas partes:
// - preparar*: confere tudo e devolve a prévia. Não grava nada.
// - executor: só roda depois da aprovação (EXECUTORS em approvals.js).
//
// Os campos gravados são os mesmos das telas do CRM. Mensagem de WhatsApp nunca
// sai daqui: ela entra em whatsapp_schedule, e o próprio CRM envia em até um
// minuto, troca {link} pelo link de pagamento e desiste se já estiver pago.

import { ETIQUETAS, etiquetaDe, lerEtiqueta } from './etiquetas.js';
import { manausToday, McpError, oneOf, requireDate, requireText } from './_shared.js';
import { valorEm } from './crm-cobranca.js';
import { proximaData } from './financas.js';
import { acharConversa, crmDb, FORMAS_PAGAMENTO, reais } from './crm.js';
import { chaveTelefone, lerGuardado, normalizarTelefone, telefoneValido } from '../../functions/api/_telefone.js';

export const RECORRENCIAS = ['none', 'weekly', 'biweekly', 'monthly', 'bimonthly', 'quarterly', 'semiannual', 'annual'];
const REPETE = {
  none: 'não repete', weekly: 'toda semana', biweekly: 'a cada 15 dias', monthly: 'todo mês', bimonthly: 'a cada 2 meses',
  quarterly: 'a cada 3 meses', semiannual: 'a cada 6 meses', annual: 'todo ano',
};
export const SITUACOES_ORCAMENTO = ['new', 'qualified', 'negotiation', 'won', 'lost'];
const TEXTO_COBRANCA = 'Olá {nome}, tudo bem? Passamos para lembrar sobre o pagamento de *{valor}* referente a {descricao}, com vencimento em {vencimento}.\n\nLink de pagamento: {link}\n\nQualquer dúvida, estamos à disposição!';

// {pix}: o CRM manda o cartao com QR Code e, na mensagem seguinte, so o codigo para copiar. A chave nunca passa por aqui.
const TEXTO_PIX = 'Olá {nome}, tudo bem? Passamos para lembrar sobre o pagamento de *{valor}* referente a {descricao}, com vencimento em {vencimento}.\n\nPara pagar por Pix, copie o código da próxima mensagem e cole no aplicativo do seu banco, ou leia o QR Code.\n\nDepois, mande o comprovante por aqui.';

const NOME_TIPO = { entrada: 'cobrança', saida: 'despesa' };
const dataBr = iso => (iso ? iso.split('-').reverse().join('/') : 'a combinar');
const recusa = (mensagem, codigo = 'campo_invalido') => { throw new McpError(mensagem, codigo); };
const veio = valor => valor !== undefined && valor !== null && valor !== '';

export function dataReal(valor, campo) {
  const data = requireDate(valor, campo);
  const dia = new Date(`${data}T00:00:00Z`);
  if (Number.isNaN(dia.getTime()) || dia.toISOString().slice(0, 10) !== data) recusa(`${campo} não existe no calendário`);
  return data;
}

function valorEmReais(valor, campo = 'valor') {
  const numero = typeof valor === 'number' ? valor : NaN;
  if (!Number.isFinite(numero) || numero <= 0 || numero > 10_000_000) recusa(`${campo} deve ser um número em reais, maior que zero (ex.: 1250.50)`);
  if (Math.abs(numero * 100 - Math.round(numero * 100)) > 1e-6) recusa(`${campo} só pode ter duas casas decimais`);
  return Math.round(numero * 100) / 100;
}

function idTexto(valor, onde) {
  const id = String(valor || '').trim().toLowerCase();
  if (!/^[0-9a-f-]{36}$/.test(id)) recusa(`Informe o id como aparece em ${onde}`);
  return id;
}

// NOVOS: o que uma acao anterior da mesma lista da Manitinha ainda vai criar.
async function acharCliente(env, id) {
  if (id && env.NOVOS?.cliente?.id === id) return env.NOVOS.cliente;
  const cliente = await crmDb(env).prepare('SELECT * FROM clients WHERE id = ?').bind(idTexto(id, 'crm_listar_clientes')).first();
  return cliente || recusa('Cliente não encontrado no CRM. Veja crm_listar_clientes.', 'nao_encontrado');
}

async function acharCategoria(env, nome, tipo) {
  const { results } = await crmDb(env).prepare('SELECT id, name FROM categories WHERE type = ? ORDER BY name').bind(tipo).all();
  const achada = results.find(c => c.name.toLowerCase() === nome.toLowerCase());
  return achada || recusa(results.length
    ? `Não há a categoria "${nome}". As que existem: ${results.map(c => c.name).join(', ')}. Crie a nova com crm_propor_categoria ou deixe sem categoria.`
    : 'O CRM não tem categorias desse tipo. Crie com crm_propor_categoria ou deixe em branco.');
}

const registro = (env, action, entity, id, metadata = {}) => crmDb(env).prepare(
  `INSERT INTO audit_logs (id, user_id, action, entity, entity_id, metadata, ip_address, user_agent, created_at)
   VALUES (?, NULL, ?, ?, ?, ?, NULL, 'maninho-mcp', datetime('now'))`
).bind(crypto.randomUUID(), action, entity, id, JSON.stringify({ via: 'assistente MCP', ...metadata }));

// ── mensagem de cobrança ──

function telefoneDe(cliente) {
  // O cadastro já guarda o número pronto (E.164). Só se lê; não se inventa país:
  // pôr 55 em todo número de 10 ou 11 dígitos quebrava cliente de fora.
  const numero = lerGuardado(cliente.whatsapp || cliente.phone || '');
  if (!numero) recusa(`${cliente.name} está sem um WhatsApp válido no cadastro do CRM`, 'sem_whatsapp');
  return numero;
}

function quandoEnviar(valor) {
  const texto = String(valor || 'agora').trim();
  if (texto === 'agora') return null;
  const m = texto.match(/^(\d{4}-\d{2}-\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) recusa('O envio deve ser "agora" ou "AAAA-MM-DD HH:MM", no horário de Manaus');
  const data = new Date(`${dataReal(m[1], 'data do envio')}T${m[2]}:${m[3]}:00-04:00`);
  if (data <= new Date()) recusa('A data do envio já passou. Use "agora" para mandar logo.');
  if (data > new Date(Date.now() + 366 * 864e5)) recusa('A data do envio está longe demais');
  return data.toISOString();
}

const CABECALHO = '*MENSAGEM AUTOMÁTICA*\nEnviada pelo agente de atendimento automático do CRM Maninho Criativos.';
// O cabecalho que ela mesma escreveu sai, para nao ir duas vezes.
const comCabecalho = t => `${CABECALHO}\n\n${t.replace(/^\s*\*?MENSAGEM AUTOMÁTICA\*?\s*/i, '').replace(/^Enviada pelo agente de atendimento automático[^\n]*\s*/i, '').trim()}`;

async function montarMensagem(env, cobranca, cliente, args) {
  const linha = await crmDb(env).prepare(
    `SELECT value->>'chargeReminderMessage' AS texto, value->>'pixKey' AS chave FROM settings WHERE key = 'company' LIMIT 1`
  ).first();
  const escrita = requireText(args.mensagem, 'mensagem', { max: args.pix === true ? 800 : 2000, required: false });
  if (args.pix !== true && escrita?.includes('{pix}')) recusa('Para cobrar com o Pix, use pix: true');
  if (args.pix === true && escrita?.includes('{link}')) recusa('Com pix: true o texto não leva {link}: vai o QR Code e o código Pix no lugar');
  if (args.pix === true && !linha?.chave) recusa('Falta a chave Pix no CRM, em Configurações', 'sem_chave');
  const modelo = args.pix === true ? `${(escrita || TEXTO_PIX).replaceAll('{pix}', '').trim()}\n\n{pix}` : escrita || linha?.texto || TEXTO_COBRANCA;
  // O texto padrao de cobranca sempre leva o cabecalho; o escrito na hora, so quando e a Manitinha.
  const texto = (args.automatica === true || !veio(args.mensagem) ? comCabecalho(modelo) : modelo)
    .replaceAll('{nome}', () => cliente.name)
    .replaceAll('{descricao}', () => cobranca.description)
    .replaceAll('{vencimento}', () => dataBr(cobranca.due_date));
  const quando = quandoEnviar(args.enviar_em);
  // {valor} e {link} ficam no texto: o CRM põe os dois no envio, já com multa e juros se tiver vencido. A prévia usa o valor do dia do envio.
  const dia = quando ? new Date(quando).toLocaleDateString('en-CA', { timeZone: 'America/Manaus' }) : undefined;
  return {
    client_id: cliente.id, client_name: cliente.name, phone: telefoneDe(cliente), message: texto, scheduled_at: quando,
    total: (await valorEm(env, cobranca, cliente, dia)).total,
  };
}

const previaMensagem = m => `WhatsApp:    ${m.phone}
${m.voz ? 'Formato:     áudio, na voz da Manitinha. Se a voz falhar na hora, o mesmo texto vai por escrito\n' : ''}Envio:       ${m.scheduled_at ? `${new Date(m.scheduled_at).toLocaleString('pt-BR', { timeZone: 'America/Manaus', dateStyle: 'short', timeStyle: 'short' })} (Manaus)` : 'agora, em até um minuto depois do sim'}
${m.message.includes('{pix}') ? 'Atenção:     Pix direto não dá baixa sozinho; confira o pagamento\n' : ''}--- mensagem que o cliente recebe ---
${m.message.replaceAll('{pix}', '[cartão com QR Code e, em outra mensagem, o código Pix para copiar]').replaceAll('{link}', '[link de pagamento, criado na hora do envio]').replaceAll('{valor}', () => (m.total ? reais(m.total) : '[valor do dia]'))}`;

function gravarMensagem(env, m, idDaCobranca, idDaMensagem, idDoRecibo = null) {
  const agora = new Date().toISOString();
  return crmDb(env).prepare(
    `INSERT INTO whatsapp_schedule (id, client_id, client_name, phone, transaction_id, receipt_id, message, scheduled_at, status, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'agendado', ?, ?)`
  ).bind(idDaMensagem, m.client_id, m.client_name, m.phone, idDaCobranca, idDoRecibo, m.message,
    m.scheduled_at && m.scheduled_at > agora ? m.scheduled_at : agora, m.voz ? 'assistente-voz' : 'assistente', agora);
}

const fimDaMensagem = m => (m.scheduled_at ? ' A mensagem ao cliente ficou agendada.'
  : ' A mensagem ao cliente entrou na fila e sai em cerca de um minuto (havendo várias, de 2 a 5 minutos entre uma e outra, para proteger o número); confira em crm_listar_mensagens.');

export async function prepararMensagem(env, args) {
  const id = idTexto(args.id, 'crm_listar_cobrancas');
  const nova = env.NOVOS?.lancamento;
  const cobranca = nova?.id === id ? (nova.type === 'entrada' ? nova : null) : await crmDb(env).prepare(`SELECT * FROM transactions WHERE id = ? AND type = 'entrada'`).bind(id).first();
  if (!cobranca) recusa('Cobrança não encontrada no CRM', 'nao_encontrado');
  if (!['pendente', 'atrasado'].includes(cobranca.status)) recusa(`Esta cobrança já está como "${cobranca.status}"`, 'ja_decidida');
  if (!cobranca.client_id) recusa('Esta cobrança não tem cliente ligado, então não há para quem enviar', 'sem_cliente');
  const mensagem = await montarMensagem(env, cobranca, await acharCliente(env, cobranca.client_id), args);
  const { results } = await crmDb(env).prepare(
    `SELECT scheduled_at FROM whatsapp_schedule WHERE transaction_id = ? AND status IN ('agendado', 'enviado')
     AND scheduled_at >= ? ORDER BY scheduled_at DESC LIMIT 1`
  ).bind(id, new Date(Date.now() - 2 * 864e5).toISOString()).all();
  return {
    title: `CRM: cobrar ${cobranca.client_name || mensagem.client_name} no WhatsApp (${reais(cobranca.amount)})`,
    summary: 'Envia uma mensagem de verdade ao cliente.',
    preview: `Cobrança:    ${cobranca.description}, ${reais(cobranca.amount)}, vence em ${dataBr(cobranca.due_date)}
${results.length ? 'ATENÇÃO:     já existe uma mensagem recente ou agendada desta cobrança\n' : ''}${previaMensagem(mensagem)}`,
    payload: { id, mensagem_id: crypto.randomUUID(), mensagem },
  };
}

export async function enviarMensagemCrm(env, p) {
  const cobranca = await crmDb(env).prepare(
    `SELECT description FROM transactions WHERE id = ? AND status IN ('pendente', 'atrasado')`
  ).bind(p.id).first();
  if (!cobranca) throw new Error('A cobrança não está mais em aberto. Nenhuma mensagem foi enviada.');
  await crmDb(env).batch([
    gravarMensagem(env, p.mensagem, p.id, p.mensagem_id),
    registro(env, 'create', 'whatsapp_schedule', p.mensagem_id),
  ]);
  return `Cobrança por WhatsApp para ${p.mensagem.client_name}: ${cobranca.description}.${fimDaMensagem(p.mensagem)}`;
}

// ── outras mensagens ──

/** Recado falado (pedido do dono, 2026-12-31). Quem gera e envia o audio e o CRM (_lib/agendadas.ts). */
async function emVoz(env, args, mensagem) {
  if (args.em_audio !== true) return mensagem;
  if (/https?:\/\/|www\./i.test(mensagem.message)) recusa('Link não vai em áudio: tire o link ou mande por escrito');
  let fala = mensagem.message;
  // Quem nunca falou com ela precisa ouvir que e uma assistente virtual, na primeira vez.
  if (!(/manitinha/i.test(fala) && /virtual/i.test(fala))) {
    const chave = String(chaveTelefone(mensagem.phone) || mensagem.phone).slice(-8);
    const ja = await crmDb(env).prepare(
      `SELECT 1 AS sim FROM whatsapp_messages WHERE substr(phone, -8) = ? AND from_me = 1
         AND (autor ->> 'jid' = 'manitinha' OR body LIKE '%aqui é a manitinha%' OR body LIKE '%sou a manitinha%') LIMIT 1`
    ).bind(chave).first();
    if (!ja) fala = `Oi! Aqui é a Manitinha, assistente virtual da Maninho Criativos. ${fala.replace(/^(oi+e?|ol[aá])(?!\p{L})[!,. ]*/iu, '').replace(/^\p{L}/u, l => l.toUpperCase())}`;
  }
  if (fala.length > 500) recusa(`Em áudio cabem até 500 letras, uns 30 segundos, contando a apresentação. Este tem ${fala.length}: encurte`);
  return { ...mensagem, message: fala, voz: true };
}

export async function prepararLivre(env, args) {
  const cliente = await acharCliente(env, args.cliente_id);
  const texto = requireText(args.mensagem, 'mensagem', { max: 2000 }).replaceAll('{nome}', () => cliente.name);
  if (texto.includes('{')) recusa('Aqui só vale {nome}. Para mandar link de pagamento, use crm_propor_mensagem_cobranca');
  const mensagem = await emVoz(env, args, { client_id: cliente.id, client_name: cliente.name, phone: telefoneDe(cliente), message: texto, scheduled_at: quandoEnviar(args.enviar_em) });
  return {
    title: `CRM: enviar mensagem a ${cliente.name}`.slice(0, 200),
    summary: 'Envia uma mensagem de verdade ao cliente.',
    preview: `Cliente:     ${cliente.name}\n${previaMensagem(mensagem)}`,
    payload: { mensagem_id: crypto.randomUUID(), mensagem },
  };
}

export async function enviarLivreCrm(env, p) {
  await crmDb(env).batch([gravarMensagem(env, p.mensagem, null, p.mensagem_id), registro(env, 'create', 'whatsapp_schedule', p.mensagem_id)]);
  return `Mensagem para ${p.mensagem.client_name}.${fimDaMensagem(p.mensagem)}`;
}

// ── resposta dentro de uma conversa ──
// Diferente de crm_propor_mensagem: aqui o destino é uma conversa que já existe,
// então vale para quem ainda não é cliente cadastrado. Quem envia continua sendo
// o CRM: a resposta entra em whatsapp_schedule como qualquer outra.

export async function prepararResposta(env, args) {
  const conversa = await acharConversa(env, args.telefone);
  const texto = requireText(args.mensagem, 'mensagem', { max: 2000 });
  if (texto.includes('{')) {
    recusa('Aqui o texto sai como está escrito. Para mandar link de pagamento, use crm_propor_mensagem_cobranca');
  }
  const chave = chaveTelefone(conversa.phone);
  const { results: clientes } = await crmDb(env).prepare('SELECT id, name, phone, whatsapp FROM clients').all();
  const cliente = clientes.find(c => [c.whatsapp, c.phone]
    .some(v => chaveTelefone(v) === chave)) || null;
  const quem = cliente?.name || conversa.nome || conversa.phone;
  const mensagem = await emVoz(env, args, {
    client_id: cliente?.id ?? null,
    client_name: quem,
    phone: conversa.phone,
    message: texto,
    scheduled_at: quandoEnviar(args.enviar_em),
  });
  const ultima = conversa.last_body
    ? `Última da conversa: ${conversa.last_from_me ? 'você' : quem} disse "${String(conversa.last_body).slice(0, 160)}"\n`
    : '';
  return {
    title: `CRM: responder ${quem} no WhatsApp`.slice(0, 200),
    summary: 'Envia uma mensagem de verdade, na conversa que já existe.',
    preview: `Conversa:    ${quem}${cliente ? ' (cliente do CRM)' : ' (não cadastrado como cliente)'}
${ultima}${previaMensagem(mensagem)}`,
    payload: { mensagem_id: crypto.randomUUID(), mensagem },
  };
}

export async function prepararCancelamento(env, args) {
  const id = requireText(args.id, 'id', { max: 120 });
  const m = await crmDb(env).prepare('SELECT id, client_name, phone, message, scheduled_at, status FROM whatsapp_schedule WHERE id = ?').bind(id).first();
  if (!m) recusa('Mensagem não encontrada. Veja crm_listar_mensagens.', 'nao_encontrado');
  if (m.status !== 'agendado') recusa(`Esta mensagem já está como "${m.status}"`, 'ja_decidida');
  return {
    title: `CRM: cancelar a mensagem programada para ${m.client_name || m.phone}`.slice(0, 200),
    summary: 'A mensagem não será enviada.',
    preview: `Para:        ${m.client_name || m.phone}\n${previaMensagem(m).replace('que o cliente recebe', 'que deixa de ser enviada')}`,
    payload: { id, nome: m.client_name || m.phone },
  };
}

export async function cancelarMensagemCrm(env, p) {
  const linha = await crmDb(env).prepare(
    `UPDATE whatsapp_schedule SET status = 'cancelado', error = 'Cancelada a pedido, pelo assistente.' WHERE id = ? AND status = 'agendado' RETURNING id`
  ).bind(p.id).first();
  if (!linha) throw new Error('A mensagem já saiu ou já tinha sido cancelada.');
  await registro(env, 'cancel', 'whatsapp_schedule', p.id).run();
  return `Mensagem para ${p.nome} cancelada. Ela não será enviada.`;
}

export async function prepararEnvioRecibo(env, args) {
  const recibo = await crmDb(env).prepare('SELECT * FROM receipts WHERE id = ?').bind(idTexto(args.id, 'crm_listar_recibos')).first();
  if (!recibo) recusa('Recibo não encontrado no CRM', 'nao_encontrado');
  if (!recibo.has_file) recusa('Este recibo é antigo e não tem o arquivo guardado. O primeiro envio dele precisa ser pela tela Recibos.', 'sem_arquivo');
  const cliente = await acharCliente(env, recibo.client_id);
  const texto = requireText(args.mensagem, 'mensagem', { max: 1024, required: false })
    || `Olá, ${cliente.name}! Segue o recibo do pagamento de *${reais(recibo.amount)}*, referente a ${recibo.service_description}. Obrigado!`;
  const mensagem = {
    client_id: cliente.id, client_name: cliente.name, phone: telefoneDe(cliente), scheduled_at: quandoEnviar(args.enviar_em),
    message: texto.replaceAll('{nome}', () => cliente.name).slice(0, 1024),
  };
  return {
    title: `CRM: enviar o recibo de ${cliente.name} (${reais(recibo.amount)})`.slice(0, 200),
    summary: 'Envia o recibo em PDF ao cliente, de verdade.',
    preview: `Recibo:      ${recibo.number}\nServiço:     ${recibo.service_description}\n${previaMensagem(mensagem)}`,
    payload: { recibo_id: recibo.id, mensagem_id: crypto.randomUUID(), mensagem },
  };
}

// ── recibo novo ──

const EMPRESA_NO_RECIBO = ['companyName', 'document', 'phone', 'email', 'address', 'city', 'website', 'receiptDefaultText'];
const PADRAO_EMPRESA = { companyName: 'Maninhos Criativos', document: null, phone: null, email: null, address: null, receiptDefaultText: 'Recebemos o valor descrito pelos serviços/produtos prestados.' };

export async function prepararRecibo(env, args) {
  const db = crmDb(env);
  const hoje = manausToday();
  const lancamento = veio(args.cobranca_id) ? await acharLancamento(env, args.cobranca_id) : null;
  if (lancamento && lancamento.type !== 'entrada') recusa('Recibo é de cobrança, não de despesa');
  if (lancamento?.status === 'cancelado') recusa('Esta cobrança está cancelada', 'ja_decidida');
  const cliente = await acharCliente(env, veio(args.cliente_id) ? args.cliente_id : lancamento?.client_id || recusa('Informe o cliente_id ou a cobranca_id', 'campo_ausente'));
  if (lancamento?.client_id && lancamento.client_id !== cliente.id) recusa('Esta cobrança é de outro cliente');
  const servico = requireText(veio(args.servico) ? args.servico : lancamento?.description, 'servico', { max: 500 });
  if (servico.length < 2) recusa('servico está curto demais');
  const forma = veio(args.forma_pagamento) ? args.forma_pagamento : lancamento?.payment_method;
  if (!forma) recusa('Informe a forma_pagamento', 'campo_ausente');
  const [config, assinatura, repetido] = await Promise.all([
    db.prepare(`SELECT value FROM settings WHERE key = 'company' LIMIT 1`).first(),
    db.prepare('SELECT id FROM signatures WHERE removed_at IS NULL ORDER BY created_at DESC LIMIT 1').first(),
    lancamento ? db.prepare('SELECT number FROM receipts WHERE transaction_id = ? LIMIT 1').bind(lancamento.id).first() : null,
  ]);
  const salva = config ? JSON.parse(config.value) : {};
  const empresa = Object.fromEntries(EMPRESA_NO_RECIBO.map(c => [c, salva[c] ?? PADRAO_EMPRESA[c] ?? null]));
  const recibo = {
    id: crypto.randomUUID(), number: `REC-${hoje.slice(0, 4)}-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    client_id: cliente.id, client_name: cliente.name, transaction_id: lancamento?.id || null, service_description: servico,
    amount: valorEmReais(veio(args.valor) ? args.valor : lancamento?.amount), payment_method: oneOf(forma, FORMAS_PAGAMENTO, 'forma_pagamento'),
    issued_at: veio(args.data) ? dataReal(args.data, 'data') : hoje,
    notes: requireText(args.observacoes, 'observacoes', { max: 500, required: false }) || null, responsible_name: null, has_file: 1,
    // Os dados do dia ficam no recibo: mudar o cadastro depois não muda o que foi emitido.
    snapshot: JSON.stringify({ empresa, documento: cliente.document || null }), signature_id: assinatura?.id || null,
  };
  let mensagem = null;
  if (veio(args.enviar_em)) {
    const texto = requireText(args.mensagem, 'mensagem', { max: 1024, required: false })
      || `Olá, ${cliente.name}! Segue o recibo do pagamento de *${reais(recibo.amount)}*, referente a ${servico}. Obrigado!`;
    mensagem = {
      client_id: cliente.id, client_name: cliente.name, phone: telefoneDe(cliente), scheduled_at: quandoEnviar(args.enviar_em),
      message: texto.replaceAll('{nome}', () => cliente.name).slice(0, 1024),
    };
  }
  return {
    title: `CRM: emitir recibo de ${reais(recibo.amount)} para ${cliente.name}`.slice(0, 200),
    summary: `Emite o recibo no CRM${mensagem ? ' e envia o PDF de verdade ao cliente' : ''}.`,
    preview: [
      `Cliente:     ${cliente.name}`, `Serviço:     ${servico}`, `Valor:       ${reais(recibo.amount)}`, `Forma:       ${recibo.payment_method}`,
      `Data:        ${dataBr(recibo.issued_at)}`, `Assinatura:  ${assinatura ? 'a salva em Recibos' : 'nenhuma'}`,
      recibo.notes ? `Observações: ${recibo.notes}` : '',
      assinatura ? '' : 'ATENÇÃO:     não há assinatura salva; o recibo sai sem ela. Dá para salvar em Recibos, Minha assinatura',
      lancamento && lancamento.status !== 'pago' ? 'ATENÇÃO:     esta cobrança ainda não está paga no CRM' : '',
      repetido ? `ATENÇÃO:     esta cobrança já tem o recibo ${repetido.number}` : '',
      mensagem ? previaMensagem(mensagem) : 'Envio:       não envia, só emite',
    ].filter(Boolean).join('\n'),
    payload: { recibo, mensagem, mensagem_id: mensagem && crypto.randomUUID() },
  };
}

const COLUNAS_RECIBO = ['id', 'number', 'client_id', 'client_name', 'transaction_id', 'service_description', 'amount', 'payment_method',
  'issued_at', 'notes', 'responsible_name', 'has_file', 'snapshot', 'signature_id'];

export async function criarReciboCrm(env, { recibo, mensagem, mensagem_id: mensagemId }) {
  const db = crmDb(env);
  await db.batch([
    db.prepare(`INSERT INTO receipts (${COLUNAS_RECIBO.join(', ')}, created_at) VALUES (${COLUNAS_RECIBO.map(() => '?').join(', ')}, datetime('now'))`)
      .bind(...COLUNAS_RECIBO.map(c => recibo[c] ?? null)),
    registro(env, 'generate', 'receipt', recibo.id),
    ...(mensagem ? [gravarMensagem(env, mensagem, null, mensagemId, recibo.id)] : []),
  ]);
  return `Recibo ${recibo.number} emitido para ${recibo.client_name}: ${recibo.service_description}, ${reais(recibo.amount)} (id ${recibo.id}). Ele está em Recibos, no CRM.${mensagem ? fimDaMensagem(mensagem) : ''}`;
}

export async function enviarReciboCrm(env, p) {
  // Como na tela: um recibo tem no máximo um envio pendente.
  await crmDb(env).batch([
    crmDb(env).prepare(
      `UPDATE whatsapp_schedule SET status = 'cancelado', error = 'Trocada por um envio mais novo do mesmo recibo.' WHERE receipt_id = ? AND status = 'agendado'`
    ).bind(p.recibo_id),
    gravarMensagem(env, p.mensagem, null, p.mensagem_id, p.recibo_id),
    registro(env, 'create', 'whatsapp_schedule', p.mensagem_id),
  ]);
  return `Recibo para ${p.mensagem.client_name}.${fimDaMensagem(p.mensagem)}`;
}

// ── lembretes de vencimento (Configurações → Mensagens) ──

const LEMBRETES = [
  ['avisar_contas', 'expenseAlertEnabled', 'Avisar das contas a pagar'], ['dias_antes_contas', 'expenseAlertDays', 'Dias antes, para as contas'],
  ['avisar_mes_apertado', 'budgetAlertEnabled', 'Avisar quando o mês ficar abaixo do mínimo'], ['minimo_do_mes', 'monthlyMinimum', 'Quanto precisa sobrar por mês'],
  ['whatsapp_aviso', 'expenseAlertPhone', 'WhatsApp que recebe o aviso'],
];

export async function prepararLembretes(env, args) {
  const linha = await crmDb(env).prepare(`SELECT value FROM settings WHERE key = 'company' LIMIT 1`).first();
  if (!linha) recusa('Salve primeiro as configurações da empresa no CRM', 'sem_configuracao');
  const atual = JSON.parse(linha.value);
  const mudar = {};
  for (const [arg, campo] of LEMBRETES) {
    let v = args[arg];
    if (v === undefined || v === null || v === '') continue;
    if (campo.endsWith('Enabled') && typeof v !== 'boolean') recusa(`${arg} deve ser true ou false`);
    if (campo.endsWith('Days') && !(Number.isInteger(v) && v >= 0 && v <= 15)) recusa(`${arg} vai de 0 a 15`);
    if (campo === 'monthlyMinimum' && !(typeof v === 'number' && v >= 0 && v <= 10_000_000)) recusa(`${arg} deve ser um valor em reais`);
    if (campo.endsWith('Phone')) {
      if (!telefoneValido(v)) recusa('Confira o WhatsApp do aviso: com DDD, ou com + e o código do país');
      v = normalizarTelefone(v);
    }
    if (v !== atual[campo]) mudar[campo] = v;
  }
  if (!Object.keys(mudar).length) recusa('Nada mudaria nos lembretes', 'sem_mudanca');
  const fica = { ...atual, ...mudar };
  if ((fica.expenseAlertEnabled || fica.budgetAlertEnabled) && !fica.expenseAlertPhone) recusa('Informe o whatsapp_aviso, que recebe os avisos', 'campo_ausente');
  const ver = v => (v === true ? 'ligado' : v === false || v === undefined || v === null || v === '' ? 'desligado' : String(v));
  return {
    title: 'CRM: ajustar os lembretes de vencimento',
    summary: 'Muda os avisos que você recebe no WhatsApp.',
    preview: LEMBRETES.filter(([, campo]) => campo in mudar)
      .map(([, campo, rotulo]) => `${rotulo}: ${ver(mudar[campo])}  (era ${atual[campo] === undefined || atual[campo] === null || atual[campo] === '' ? 'vazio' : ver(atual[campo])})`).join('\n'),
    payload: { mudar },
  };
}

export async function configurarLembretes(env, p) {
  const campos = LEMBRETES.map(l => l[1]).filter(c => c in p.mudar);
  // json_set troca só estes campos: o resto das configurações fica como está.
  const linha = await crmDb(env).prepare(
    `UPDATE settings SET value = json_set(value, ${campos.map(c => `'$.${c}', json(?)`).join(', ')}), updated_at = datetime('now') WHERE key = 'company' RETURNING key`
  ).bind(...campos.map(c => JSON.stringify(p.mudar[c]))).first();
  if (!linha) throw new Error('As configurações da empresa não foram encontradas.');
  await registro(env, 'update', 'settings', 'company', { campos }).run();
  return 'Lembretes de vencimento ajustados.';
}

// ── categorias do Financeiro ──

const COR_PADRAO = { entrada: '#2563eb', saida: '#ea580c' };

export async function prepararCategoria(env, args) {
  const db = crmDb(env);
  const atual = veio(args.id) ? await db.prepare('SELECT id, name, type FROM categories WHERE id = ?').bind(idTexto(args.id, 'crm_listar_categorias')).first() : null;
  if (veio(args.id) && !atual) recusa('Categoria não encontrada. Veja crm_listar_categorias.', 'nao_encontrado');
  if (args.apagar === true) {
    if (!atual) recusa('Informe o id da categoria que vai ser apagada', 'campo_ausente');
    const { usos } = await db.prepare('SELECT COUNT(*) usos FROM transactions WHERE category_id = ?').bind(atual.id).first();
    return {
      title: `CRM: apagar a categoria ${atual.name}`, summary: `${usos} lançamento(s) ficam sem categoria. Nenhum é apagado.`,
      preview: `Apagar:       ${atual.name}\nLançamentos:  ${usos}, que ficam sem categoria`, payload: { id: atual.id, nome: atual.name, apagar: true },
    };
  }
  const type = atual ? atual.type : ({ despesa: 'saida', cobranca: 'entrada' })[oneOf(args.tipo, ['despesa', 'cobranca'], 'tipo')];
  const nome = requireText(args.nome, 'nome', { max: 60 }).replace(/\s+/g, ' ');
  if (nome.length < 2) recusa('Dê um nome para a categoria');
  const { results } = await db.prepare('SELECT id, name FROM categories WHERE type = ?').bind(type).all();
  if (results.some(c => c.id !== atual?.id && c.name.toLowerCase() === nome.toLowerCase())) recusa(`Já existe a categoria "${nome}"`, 'duplicada');
  if (atual?.name === nome) recusa('Nada mudaria na categoria', 'sem_mudanca');
  return {
    title: atual ? `CRM: renomear a categoria ${atual.name}` : `CRM: criar a categoria ${nome}`, summary: `Categoria de ${NOME_TIPO[type]}.`,
    preview: [atual ? `Era:   ${atual.name}` : '', `Nome:  ${nome}`, `Tipo:  ${NOME_TIPO[type]}`].filter(Boolean).join('\n'),
    payload: { id: atual?.id || crypto.randomUUID(), nome, type, nova: !atual },
  };
}

export async function salvarCategoriaCrm(env, p) {
  const db = crmDb(env);
  if (p.apagar) {
    await db.batch([
      db.prepare('UPDATE transactions SET category_id = NULL WHERE category_id = ?').bind(p.id),
      db.prepare('DELETE FROM categories WHERE id = ?').bind(p.id),
      registro(env, 'delete', 'category', p.id),
    ]);
    return `Categoria "${p.nome}" apagada.`;
  }
  // A mesma categoria pode ter sido criada na tela depois da proposta.
  const livre = 'NOT EXISTS (SELECT 1 FROM categories WHERE type = ? AND lower(name) = lower(?) AND id <> ?)';
  const feita = p.nova
    ? await db.prepare(`INSERT INTO categories (id, name, type, color) SELECT ?, ?, ?, ? WHERE ${livre} RETURNING id`).bind(p.id, p.nome, p.type, COR_PADRAO[p.type], p.type, p.nome, p.id).first()
    : await db.prepare(`UPDATE categories SET name = ? WHERE id = ? AND ${livre} RETURNING id`).bind(p.nome, p.id, p.type, p.nome, p.id).first();
  if (!feita) throw new Error('A categoria mudou depois da proposta. Veja crm_listar_categorias.');
  await registro(env, p.nova ? 'create' : 'update', 'category', p.id).run();
  return `Categoria "${p.nome}" ${p.nova ? 'criada' : 'renomeada'}.`;
}

// ── lançamentos ──

const mostrarLancamento = (l, extra = []) => [
  `Tipo:        ${NOME_TIPO[l.type]}`,
  `Descrição:   ${l.description}`,
  l.type === 'entrada' || l.client_name ? `Cliente:     ${l.client_name || '(sem cliente)'}` : '',
  `Valor:       ${reais(l.amount)}`,
  `Vencimento:  ${dataBr(l.due_date)}`,
  `Competência: ${dataBr(l.competence_date)}`,
  `Situação:    ${l.status}${l.paid_at ? ` em ${dataBr(l.paid_at)}` : ''}`,
  l.payment_method ? `Forma:       ${l.payment_method}` : '',
  l.recurrence !== 'none' ? `Repete:      ${REPETE[l.recurrence]}` : '',
  l.notes ? `Observações: ${l.notes}` : '',
  ...extra,
].filter(Boolean).join('\n');

export async function prepararLancamento(env, args) {
  const type = oneOf(args.tipo, ['despesa', 'cobranca'], 'tipo') === 'despesa' ? 'saida' : 'entrada';
  const cliente = veio(args.cliente_id) ? await acharCliente(env, args.cliente_id) : null;
  const status = oneOf(args.situacao, ['pendente', 'pago'], 'situacao', 'pendente');
  const forma = veio(args.forma_pagamento) ? oneOf(args.forma_pagamento, FORMAS_PAGAMENTO, 'forma_pagamento') : null;
  let paidAt = null;
  if (status === 'pago') {
    paidAt = dataReal(args.data_pagamento, 'data_pagamento');
    if (paidAt > manausToday()) recusa('data_pagamento não pode ser no futuro');
    if (!forma) recusa('Informe a forma_pagamento do que já foi pago', 'campo_ausente');
  }
  const vencimento = dataReal(args.vencimento, 'vencimento');
  const categoria = veio(args.categoria) ? await acharCategoria(env, String(args.categoria).trim(), type) : null;
  const linha = {
    id: crypto.randomUUID(), type, category_id: categoria?.id || null,
    description: requireText(args.descricao, 'descricao', { max: 240 }),
    client_id: cliente?.id || null, client_name: cliente?.name || null,
    amount: valorEmReais(args.valor), competence_date: veio(args.competencia) ? dataReal(args.competencia, 'competencia') : vencimento,
    due_date: vencimento, paid_at: paidAt, status, payment_method: forma,
    notes: requireText(args.observacoes, 'observacoes', { max: 1000, required: false }) || null,
    recurrence: oneOf(args.recorrencia, RECORRENCIAS, 'recorrencia', 'none'),
  };
  if (linha.description.length < 2) recusa('descricao está curta demais');
  let mensagem = null;
  if (veio(args.enviar_em)) {
    if (type !== 'entrada' || status !== 'pendente') recusa('Só dá para enviar mensagem de uma cobrança em aberto');
    if (!cliente) recusa('Para enviar a mensagem, informe o cliente_id', 'campo_ausente');
    mensagem = await montarMensagem(env, linha, cliente, args);
  }
  const igual = await crmDb(env).prepare(
    `SELECT description FROM transactions WHERE type = ? AND amount = ? AND due_date = ? AND client_id IS ? AND status <> 'cancelado' LIMIT 1`
  ).bind(type, linha.amount, vencimento, linha.client_id).first();
  const nome = NOME_TIPO[type];
  return {
    title: `CRM: criar ${nome} de ${reais(linha.amount)}${cliente ? ` para ${cliente.name}` : ` (${linha.description})`}`.slice(0, 200),
    summary: `Lança uma ${nome} no Financeiro do CRM${mensagem ? ' e envia uma mensagem de verdade ao cliente' : ''}.`,
    preview: mostrarLancamento(linha, [
      categoria ? `Categoria:   ${categoria.name}` : '',
      igual ? `ATENÇÃO:     já existe um lançamento com o mesmo valor e vencimento: ${igual.description}` : '',
      mensagem ? previaMensagem(mensagem) : '',
    ]),
    payload: { linha, mensagem, mensagem_id: mensagem && crypto.randomUUID() },
  };
}

const COLUNAS = ['id', 'type', 'category_id', 'description', 'client_id', 'client_name', 'amount', 'competence_date', 'due_date',
  'paid_at', 'status', 'payment_method', 'notes', 'recurrence', 'recurrence_day', 'generated_from'];
const inserir = (env, linha) => {
  const agora = new Date().toISOString();
  return crmDb(env).prepare(
    `INSERT INTO transactions (${COLUNAS.join(', ')}, created_at, updated_at) VALUES (${COLUNAS.map(() => '?').join(', ')}, ?, ?)`
  ).bind(...COLUNAS.map(c => linha[c] ?? null), agora, agora);
};

export async function criarLancamentoCrm(env, { linha, mensagem, mensagem_id: mensagemId }) {
  await crmDb(env).batch([
    inserir(env, linha),
    registro(env, 'create', 'transaction', linha.id),
    ...(mensagem ? [gravarMensagem(env, mensagem, linha.id, mensagemId)] : []),
  ]);
  const nome = NOME_TIPO[linha.type];
  return `${nome[0].toUpperCase()}${nome.slice(1)} criada no CRM: ${linha.description}, ${reais(linha.amount)}, vence em ${dataBr(linha.due_date)} (id ${linha.id}).${mensagem ? fimDaMensagem(mensagem) : ''}`;
}

async function acharLancamento(env, id) {
  if (id && env.NOVOS?.lancamento?.id === id) return env.NOVOS.lancamento;
  const linha = await crmDb(env).prepare('SELECT * FROM transactions WHERE id = ?')
    .bind(idTexto(id, 'crm_listar_cobrancas ou crm_listar_despesas')).first();
  return linha || recusa('Lançamento não encontrado no CRM', 'nao_encontrado');
}

export async function prepararAlteracao(env, args) {
  const atual = await acharLancamento(env, args.id);
  if (atual.status === 'cancelado') recusa('Este lançamento já está cancelado', 'ja_decidida');
  const mudar = {};
  if (args.cancelar === true) mudar.status = 'cancelado';
  else if (atual.status === 'pago' && ['valor', 'vencimento'].some(c => veio(args[c]))) {
    recusa('Este lançamento já está pago: o valor e o vencimento só mudam pela tela do CRM', 'ja_decidida');
  }
  if (!mudar.status) {
    if (veio(args.descricao)) mudar.description = requireText(args.descricao, 'descricao', { max: 240 });
    if (veio(args.valor)) mudar.amount = valorEmReais(args.valor);
    if (veio(args.vencimento)) mudar.due_date = dataReal(args.vencimento, 'vencimento');
    if (veio(args.competencia)) mudar.competence_date = dataReal(args.competencia, 'competencia');
    if (veio(args.forma_pagamento)) mudar.payment_method = oneOf(args.forma_pagamento, FORMAS_PAGAMENTO, 'forma_pagamento');
    if (veio(args.recorrencia)) mudar.recurrence = oneOf(args.recorrencia, RECORRENCIAS, 'recorrencia');
    if (veio(args.observacoes)) mudar.notes = requireText(args.observacoes, 'observacoes', { max: 1000 });
    if (veio(args.categoria)) mudar.category_id = (await acharCategoria(env, String(args.categoria).trim(), atual.type)).id;
    if (veio(args.cliente_id)) {
      const cliente = await acharCliente(env, args.cliente_id);
      Object.assign(mudar, { client_id: cliente.id, client_name: cliente.name });
    }
    // A cobrança vencida que ganhou data nova volta a ser pendente.
    if (mudar.due_date && atual.status === 'atrasado' && mudar.due_date >= manausToday()) mudar.status = 'pendente';
    for (const campo of Object.keys(mudar)) if (mudar[campo] === atual[campo]) delete mudar[campo];
    // O link antigo cobraria o valor ou a data de antes: um novo é criado no próximo envio.
    if ((mudar.amount || mudar.due_date) && /mercadopago|infinitepay/i.test(atual.payment_link || '')) mudar.payment_link = null;
    // O dia combinado da série acompanha o vencimento novo.
    if (mudar.due_date && atual.recurrence_day) mudar.recurrence_day = null;
  }
  if (!Object.keys(mudar).length) recusa('Nada mudaria neste lançamento', 'sem_mudanca');
  const nome = NOME_TIPO[atual.type];
  const cancela = mudar.status === 'cancelado';
  return {
    title: `CRM: ${cancela ? 'cancelar' : 'alterar'} ${nome} "${atual.description}" (${reais(atual.amount)})`.slice(0, 200),
    summary: cancela ? `A ${nome} fica como cancelada, sem ser apagada.` : `Altera a ${nome} no CRM.`,
    preview: cancela ? mostrarLancamento(atual) : `--- como está ---\n${mostrarLancamento(atual)}\n\n--- como fica ---\n${mostrarLancamento({ ...atual, ...mudar })}${args.categoria && mudar.category_id ? `\nCategoria:   ${args.categoria}` : ''}${mudar.payment_link === null ? '\nLink de pagamento: o antigo é descartado' : ''}`,
    payload: { id: atual.id, mudar, updated_at: atual.updated_at ?? null },
  };
}

const EDITAVEIS = ['status', 'description', 'amount', 'due_date', 'competence_date', 'payment_method', 'recurrence', 'notes', 'category_id', 'client_id', 'client_name', 'payment_link', 'recurrence_day', 'original_amount'];

export async function alterarLancamentoCrm(env, p) {
  const campos = Object.keys(p.mudar).filter(c => EDITAVEIS.includes(c));
  // updated_at no WHERE: se alguém mexeu depois da proposta, nada é gravado por cima.
  const linha = await crmDb(env).prepare(
    `UPDATE transactions SET ${campos.map(c => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND updated_at IS ? RETURNING description, amount, status`
  ).bind(...campos.map(c => p.mudar[c]), new Date().toISOString(), p.id, p.updated_at).first();
  if (!linha) throw new Error('O lançamento mudou no CRM depois da proposta. Nada foi alterado.');
  await registro(env, p.mudar.status === 'cancelado' ? 'cancel' : 'update', 'transaction', p.id, { campos }).run();
  return `Lançamento do CRM ${linha.status === 'cancelado' ? 'cancelado' : 'alterado'}: ${linha.description}, ${reais(linha.amount)}.`;
}

export async function prepararProxima(env, args) {
  const atual = await acharLancamento(env, args.id);
  if (!atual.recurrence || atual.recurrence === 'none') recusa('Este lançamento não é recorrente');
  if (atual.status === 'cancelado') recusa('Este lançamento está cancelado');
  const filha = await crmDb(env).prepare('SELECT status FROM transactions WHERE generated_from = ?').bind(atual.id).first();
  if (filha && filha.status !== 'cancelado') recusa('A próxima já existe no CRM', 'ja_existe');
  const dia = atual.recurrence_day ?? Number((atual.due_date || atual.competence_date).slice(8, 10));
  const linha = {
    ...atual, id: crypto.randomUUID(), status: 'pendente', paid_at: null, amount: atual.original_amount ?? atual.amount,
    competence_date: proximaData(atual.competence_date, atual.recurrence, 1, atual.competence_date === (atual.due_date || atual.competence_date) ? dia : null),
    due_date: atual.due_date ? proximaData(atual.due_date, atual.recurrence, 1, dia) : null,
    // Índice único no CRM: cada lançamento gera a próxima uma vez só, por aqui ou pela rotina automática.
    recurrence_day: dia, generated_from: filha ? null : atual.id,
  };
  const ja = await crmDb(env).prepare(
    `SELECT 1 FROM transactions WHERE type = ? AND description = ? AND client_id IS ? AND due_date IS ? AND competence_date = ? AND status <> 'cancelado' LIMIT 1`
  ).bind(linha.type, linha.description, linha.client_id, linha.due_date, linha.competence_date).first();
  if (ja) recusa(`A próxima já existe no CRM, com vencimento em ${dataBr(linha.due_date)}`, 'ja_existe');
  return {
    title: `CRM: gerar a próxima ${NOME_TIPO[linha.type]} "${linha.description}" (${reais(linha.amount)})`.slice(0, 200),
    summary: `Cria a próxima ocorrência, com vencimento em ${dataBr(linha.due_date)}.`,
    preview: mostrarLancamento(linha),
    payload: { linha: Object.fromEntries(COLUNAS.map(c => [c, linha[c] ?? null])) },
  };
}

// ── clientes ──

const limpo = v => String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

// Mesma conta do CRM (packages/shared/documento.ts). CNPJ aceita letras.
export function documentoValido(valor) {
  const d = limpo(valor);
  const cpf = /^\d{11}$/.test(d);
  if ((!cpf && !/^[0-9A-Z]{12}\d{2}$/.test(d)) || /^(.)\1+$/.test(d)) return false;
  const digito = base => {
    let peso = 2; let soma = 0;
    for (let i = base.length - 1; i >= 0; i -= 1) {
      soma += (base.charCodeAt(i) - 48) * peso;
      peso = peso === (cpf ? 11 : 9) ? 2 : peso + 1;
    }
    return soma % 11 < 2 ? 0 : 11 - (soma % 11);
  };
  const corpo = d.slice(0, -2);
  return d.endsWith(`${digito(corpo)}${digito(`${corpo}${digito(corpo)}`)}`);
}

const CAMPOS_CLIENTE = [
  ['nome', 'name', 160, 'Nome'], ['documento', 'document', 32, 'CPF/CNPJ'], ['telefone', 'phone', 32, 'Telefone'],
  ['whatsapp', 'whatsapp', 32, 'WhatsApp'], ['email', 'email', 254, 'E-mail'], ['endereco', 'address', 500, 'Endereço'],
  ['responsavel', 'responsible', 160, 'Responsável'], ['instagram', 'instagram', 60, 'Instagram'], ['observacoes', 'notes', 1000, 'Observações'],
];

async function documentoEmUso(env, documento, id) {
  const { results } = await crmDb(env).prepare('SELECT id, name, document FROM clients WHERE document IS NOT NULL').all();
  return results.find(c => c.id !== id && limpo(c.document) === limpo(documento));
}

export async function prepararCliente(env, args) {
  const atual = veio(args.id) ? await acharCliente(env, args.id) : null;
  const dados = {};
  for (const [arg, coluna, max] of CAMPOS_CLIENTE) if (veio(args[arg])) dados[coluna] = requireText(args[arg], arg, { max });
  if (!atual && (dados.name || '').length < 2) recusa('Informe o nome do cliente', 'campo_ausente');
  if (dados.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dados.email)) recusa('Confira o e-mail');
  for (const campo of ['phone', 'whatsapp']) {
    if (!dados[campo]) continue;
    if (!telefoneValido(dados[campo])) recusa('Confira o telefone: com DDD, ou com + e o código do país');
    // GUARDAR já normalizado. Validar e gravar o texto cru deixava o cadastro
    // com a máscara ("(92) 90000-0000") e a conversa do WhatsApp não casava
    // com o cliente, porque a chave de pareamento sai do número completo.
    dados[campo] = normalizarTelefone(dados[campo]);
  }
  if (dados.document && limpo(dados.document) !== limpo(atual?.document)) {
    if (!documentoValido(dados.document)) recusa('Confira o CPF ou CNPJ: o número não é válido');
    const outro = await documentoEmUso(env, dados.document, atual?.id);
    if (outro) recusa(`Já existe um cliente com este CPF ou CNPJ: ${outro.name}`, 'ja_existe');
  }
  if (veio(args.dia_pagamento)) {
    if (!Number.isInteger(args.dia_pagamento) || args.dia_pagamento < 1 || args.dia_pagamento > 31) recusa('dia_pagamento deve ir de 1 a 31');
    dados.payment_day = args.dia_pagamento;
  }
  if (veio(args.valor_mensal)) dados.monthly_amount = valorEmReais(args.valor_mensal, 'valor_mensal');
  if (!Object.keys(dados).length) recusa('Nada para salvar', 'campo_ausente');
  const parecido = atual ? null : await crmDb(env).prepare('SELECT name FROM clients WHERE lower(name) = lower(?) LIMIT 1').bind(dados.name).first();
  const preview = [
    ...CAMPOS_CLIENTE.map(([, coluna, , rotulo]) => [rotulo, coluna, v => v]),
    ['Dia de pagamento', 'payment_day', v => v], ['Valor mensal', 'monthly_amount', reais],
  ].filter(([, coluna]) => coluna in dados)
    .map(([rotulo, coluna, ver]) => `${rotulo}: ${ver(dados[coluna])}${atual ? `  (era ${atual[coluna] ? ver(atual[coluna]) : 'vazio'})` : ''}`);
  if (parecido) preview.push('ATENÇÃO: já existe um cliente com este nome');
  return {
    title: `CRM: ${atual ? `alterar cliente ${atual.name}` : `cadastrar cliente ${dados.name}`}`.slice(0, 200),
    summary: atual ? 'Altera só os campos abaixo.' : 'Cria um cliente no CRM.',
    preview: preview.join('\n'),
    payload: { id: atual?.id || crypto.randomUUID(), novo: !atual, dados, updated_at: atual?.updated_at ?? null },
  };
}

const COLUNAS_CLIENTE = [...CAMPOS_CLIENTE.map(c => c[1]), 'payment_day', 'monthly_amount'];

export async function salvarClienteCrm(env, p) {
  const db = crmDb(env);
  const agora = new Date().toISOString();
  const campos = COLUNAS_CLIENTE.filter(c => c in p.dados);
  if (p.dados.document && await documentoEmUso(env, p.dados.document, p.id)) throw new Error('Já existe um cliente com este CPF ou CNPJ. Nada foi alterado.');
  if (p.novo) {
    await db.prepare(
      `INSERT INTO clients (id, ${campos.join(', ')}, registered_at, updated_at) VALUES (?, ${campos.map(() => '?').join(', ')}, ?, ?)`
    ).bind(p.id, ...campos.map(c => p.dados[c]), agora, agora).run();
  } else {
    const linha = await db.prepare(
      `UPDATE clients SET ${campos.map(c => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND updated_at IS ? RETURNING id`
    ).bind(...campos.map(c => p.dados[c]), agora, p.id, p.updated_at).first();
    if (!linha) throw new Error('O cadastro mudou no CRM depois da proposta. Nada foi alterado.');
  }
  await registro(env, p.novo ? 'create' : 'update', 'client', p.id, { campos }).run();
  return `Cliente ${p.novo ? `criado no CRM: ${p.dados.name}` : 'alterado no CRM'} (id ${p.id}).`;
}

// ── etapa do cliente (a etiqueta que aparece no chat e na tela de clientes) ──

export async function prepararEtapa(env, args) {
  const atual = await acharCliente(env, args.cliente_id);
  const pedido = requireText(args.etapa, 'etapa', { max: 60 });
  // Aceita a chave ou o rótulo, com ou sem acento: o pedido chega em palavras.
  const nova = /^(nenhuma|sem etapa|sem etiqueta)$/i.test(pedido.trim()) ? null : lerEtiqueta(pedido);
  if (nova === null && !/^(nenhuma|sem etapa|sem etiqueta)$/i.test(pedido.trim())) {
    recusa(`Etapa desconhecida. As que existem: ${ETIQUETAS.map(e => e.rotulo).join(', ')}`);
  }
  if ((atual.etiqueta ?? null) === nova) recusa(`${atual.name} já está em "${etiquetaDe(nova)?.rotulo ?? 'sem etapa'}"`, 'nada_a_fazer');
  const de = etiquetaDe(atual.etiqueta)?.rotulo ?? 'sem etapa';
  const para = etiquetaDe(nova)?.rotulo ?? 'sem etapa';
  return {
    title: `CRM: ${atual.name} em "${para}"`.slice(0, 200),
    summary: 'Muda só a etapa do cliente. Não avisa o cliente.',
    preview: `Cliente: ${atual.name}\nEtapa: ${de} → ${para}`,
    payload: { id: atual.id, etiqueta: nova, nome: atual.name, antes: atual.etiqueta ?? null, rotulo: para },
  };
}

export async function mudarEtapaCrm(env, p) {
  const linha = await crmDb(env)
    .prepare('UPDATE clients SET etiqueta = ?, updated_at = ? WHERE id = ? AND (etiqueta IS ?) RETURNING id')
    .bind(p.etiqueta, new Date().toISOString(), p.id, p.antes)
    .first();
  if (!linha) throw new Error('A etapa mudou no CRM depois da proposta. Nada foi alterado.');
  await registro(env, 'update', 'client', p.id, { etiqueta: p.etiqueta }).run();
  return `${p.nome} agora está em "${p.rotulo}".`;
}

// ── pedidos de orçamento (tabela leads, no banco do site) ──

export async function prepararOrcamento(env, args) {
  const id = Number(args.id);
  if (!Number.isInteger(id) || id <= 0) recusa('Informe o id do pedido, como aparece em crm_listar_orcamentos');
  const atual = await env.DB.prepare('SELECT id, name, service, status, internal_notes FROM leads WHERE id = ?').bind(id).first();
  if (!atual) recusa('Pedido de orçamento não encontrado', 'nao_encontrado');
  const status = veio(args.situacao) ? oneOf(args.situacao, SITUACOES_ORCAMENTO, 'situacao') : null;
  const nota = requireText(args.anotacao, 'anotacao', { max: 2000, required: false }) || null;
  if (!status && !nota) recusa('Informe a situacao ou a anotacao', 'campo_ausente');
  return {
    title: `CRM: atualizar o orçamento de ${atual.name}`.slice(0, 200),
    summary: 'Atualiza o pedido na tela Orçamentos do CRM.',
    preview: [`Pedido:    #${id} ${atual.name}${atual.service ? `, ${atual.service}` : ''}`,
      status ? `Situação:  ${status} (era ${atual.status})` : '', nota ? `Anotação, somada às que já existem: ${nota}` : ''].filter(Boolean).join('\n'),
    payload: { id, status, nota },
  };
}

export async function atualizarOrcamento(env, p) {
  const linha = await env.DB.prepare(
    `UPDATE leads SET status = COALESCE(?1, status), updated_at = datetime('now'),
      internal_notes = CASE WHEN ?2 IS NULL THEN internal_notes WHEN COALESCE(internal_notes, '') = '' THEN ?2 ELSE internal_notes || char(10) || ?2 END
     WHERE id = ?3 RETURNING name`
  ).bind(p.status, p.nota, p.id).first();
  if (!linha) throw new Error('O pedido não existe mais.');
  await registro(env, 'update', 'pedido', String(p.id), { status: p.status, notes: Boolean(p.nota) }).run();
  return `Orçamento de ${linha.name} atualizado.`;
}
