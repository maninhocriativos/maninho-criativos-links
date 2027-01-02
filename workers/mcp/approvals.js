// Fila de aprovacao. A IA nunca escreve no sistema: ela registra uma proposta
// aqui, o dono abre a tela, confere e aprova. So a aprovacao executa.

import { guardarRegra } from './manitinha-regras.js';
import { mudarVigia } from './manitinha-vigias.js';
import { tocarMusica } from './manitinha-musica.js';
import { criarCampanha, criarPublico, editarAnuncio, mudarAnuncio, mudarLimites } from './manitinha-anuncios.js';
import { audit, centsToBRL, McpError, permissoesDesligadas, TELA_APROVACOES } from './_shared.js';
import { mudarAutomaticaCrm } from './crm-cobranca.js';
import { baixarCobrancaCrm, baixarDespesaCrm } from './crm.js';
import {
  alterarLancamentoCrm, atualizarOrcamento, cancelarMensagemCrm, configurarLembretes, criarLancamentoCrm, salvarCategoriaCrm,
  enviarLivreCrm, enviarMensagemCrm, criarReciboCrm, enviarReciboCrm, mudarEtapaCrm,
  salvarClienteCrm,
} from './crm-escrita.js';
import { enviarEmail } from './manitinha-email.js';
import { criarDocumento } from './manitinha-documentos.js';
import { publicarNoInstagram, responderDirect } from './manitinha-instagram.js';
import { editarDadosDaPagina, publicarNoFacebook, responderComentarioFacebook, responderMessenger } from './manitinha-facebook.js';
import { apagarOPost, chamarNoMessenger, corrigirPost, cuidarDoComentario } from './manitinha-facebook-mais.js';
import { desmarcarPost, retomarLembretes } from './manitinha-posts.js';
import { responderComentario } from './manitinha-comentarios.js';
import { cancelarReuniao, guardarEnsino, marcarReuniao, remarcarReuniao } from './manitinha-extras.js';
import { mudarAjuste, mudarConversa, mudarPermissao, resolverErro } from './manitinha-sistema.js';

const ACTION_TTL_HOURS = 72;

// Ações do assistente, com o rótulo que o dono vê na tela de permissões.
const FINANCEIRO = 'Financeiro do CRM';
const WHATSAPP = 'WhatsApp e lembretes';
const CADASTROS = 'Clientes e orçamentos do CRM';
export const ACOES = [
  { tool: 'crm.lancamento.criar', rotulo: 'Criar despesa ou cobrança', area: FINANCEIRO },
  { tool: 'crm.lancamento.alterar', rotulo: 'Alterar ou cancelar despesa ou cobrança', area: FINANCEIRO },
  { tool: 'crm.cobranca.baixar', rotulo: 'Dar baixa em cobrança', area: FINANCEIRO },
  { tool: 'crm.despesa.baixar', rotulo: 'Dar baixa em despesa', area: FINANCEIRO },
  { tool: 'crm.categoria.salvar', rotulo: 'Criar, renomear ou apagar categoria', area: FINANCEIRO },
  { tool: 'crm.recibo.criar', rotulo: 'Emitir recibo', area: FINANCEIRO },
  { tool: 'crm.mensagem.enviar', rotulo: 'Enviar cobrança ao cliente', area: WHATSAPP },
  { tool: 'crm.mensagem.livre', rotulo: 'Enviar outra mensagem ao cliente', area: WHATSAPP },
  { tool: 'crm.conversa.responder', rotulo: 'Responder uma conversa do WhatsApp', area: WHATSAPP },
  { tool: 'crm.recibo.enviar', rotulo: 'Enviar recibo ao cliente', area: WHATSAPP },
  { tool: 'crm.mensagem.cancelar', rotulo: 'Cancelar mensagem programada', area: WHATSAPP },
  { tool: 'crm.cobranca.retomar', rotulo: 'Voltar com os lembretes quando o dinheiro do comprovante não caiu', area: WHATSAPP },
  { tool: 'crm.cobranca.automatica', rotulo: 'Ligar ou desligar a cobrança automática de um cliente', area: WHATSAPP },
  { tool: 'crm.lembretes', rotulo: 'Ajustar os avisos de vencimento para você', area: WHATSAPP },
  { tool: 'crm.cliente.salvar', rotulo: 'Cadastrar ou alterar cliente', area: CADASTROS },
  { tool: 'crm.cliente.etapa', rotulo: 'Mudar a etapa do cliente', area: CADASTROS },
  { tool: 'crm.orcamento.atualizar', rotulo: 'Atualizar pedido de orçamento', area: CADASTROS },
  { tool: 'crm.manitinha.aprender', rotulo: 'Guardar o que você ensina à Manitinha', area: 'Manitinha' },
  { tool: 'crm.manitinha.regra', rotulo: 'Guardar regras da revisão da noite', area: 'Manitinha' },
  { tool: 'crm.reuniao.marcar', rotulo: 'Marcar reunião no Google Agenda e enviar o link', area: 'Manitinha' },
  { tool: 'crm.reuniao.remarcar', rotulo: 'Mudar o horário de reunião marcada por ela', area: 'Manitinha' },
  { tool: 'crm.reuniao.cancelar', rotulo: 'Cancelar reunião marcada por ela', area: 'Manitinha' },
  { tool: 'crm.email.enviar', rotulo: 'Enviar e responder e-mail pelo seu Gmail', area: 'Manitinha' },
  { tool: 'crm.documento.criar', rotulo: 'Criar documento, planilha ou página do Notion para você', area: 'Manitinha' },
  { tool: 'crm.instagram.publicar', rotulo: 'Publicar no Instagram: foto, story e reel', area: 'Manitinha' },
  { tool: 'crm.instagram.responder', rotulo: 'Responder no Direct quando você pedir', area: 'Manitinha' },
  { tool: 'crm.instagram.comentar', rotulo: 'Responder comentário quando você pedir', area: 'Manitinha' },
  { tool: 'crm.facebook.publicar', rotulo: 'Publicar no Facebook e trocar a capa e a foto da Página', area: 'Manitinha' },
  { tool: 'crm.facebook.pagina', rotulo: 'Editar a bio, a descrição e os contatos da Página do Facebook', area: 'Manitinha' },
  { tool: 'crm.facebook.chamar', rotulo: 'Chamar no Messenger quem comentou na Página', area: 'Manitinha' },
  { tool: 'crm.facebook.corrigir', rotulo: 'Corrigir o texto de um post do Facebook', area: 'Manitinha' },
  { tool: 'crm.facebook.apagar', rotulo: 'Apagar um post do Facebook', area: 'Manitinha' },
  { tool: 'crm.facebook.moderar', rotulo: 'Ocultar, apagar ou curtir comentário do Facebook', area: 'Manitinha' },
  { tool: 'crm.facebook.responder', rotulo: 'Responder no Messenger quando você pedir', area: 'Manitinha' },
  { tool: 'crm.facebook.comentar', rotulo: 'Responder comentário do Facebook quando você pedir', area: 'Manitinha' },
  { tool: 'crm.manitinha.conversa', rotulo: 'Travar, liberar ou arquivar uma conversa', area: 'Manitinha' },
  { tool: 'crm.anuncios.criar', rotulo: 'Criar campanha de anúncio, sempre pausada', area: 'Manitinha' },
  { tool: 'crm.instagram.desmarcar', rotulo: 'Desmarcar um post agendado quando você pedir', area: 'Manitinha' },
  { tool: 'crm.anuncios.pausar', rotulo: 'Pausar campanha de anúncio quando você pedir', area: 'Manitinha' },
  { tool: 'crm.anuncios.mudar', rotulo: 'Ativar campanha e mudar orçamento de anúncio', area: 'Manitinha' },
  { tool: 'crm.anuncios.editar', rotulo: 'Mudar público, datas e anúncio de campanha que já existe', area: 'Manitinha' },
  { tool: 'crm.anuncios.publico', rotulo: 'Criar público de quem interagiu com o perfil', area: 'Manitinha' },
  { tool: 'crm.anuncios.limites', rotulo: 'Mudar o limite de gasto e quando ela avisa e pausa os anúncios', area: 'Manitinha' },
  { tool: 'crm.manitinha.vigia', rotulo: 'Ligar e encerrar vigias (avisos só para você)', area: 'Manitinha' },
  { tool: 'crm.musica.tocar', rotulo: 'Tocar música no seu iPhone, pelo Apple Music', area: 'Manitinha' },
  { tool: 'crm.sistema.ajustar', rotulo: 'Mudar configurações do sistema', area: 'Manitinha' },
  { tool: 'crm.sistema.permissao', rotulo: 'Ligar ou desligar outras permissões', area: 'Manitinha' },
  { tool: 'crm.erro.resolver', rotulo: 'Marcar falha do sistema como resolvida', area: 'Manitinha' },
  { tool: 'cliente.salvar', rotulo: 'Cadastrar ou alterar cliente', area: 'Clientes e projetos do site' },
  { tool: 'projeto.salvar', rotulo: 'Criar ou atualizar projeto', area: 'Clientes e projetos do site' },
  { tool: 'cobranca.criar', rotulo: 'Criar cobrança', area: 'Financeiro do site' },
  { tool: 'cobranca.baixar', rotulo: 'Dar baixa em cobrança', area: 'Financeiro do site' },
  { tool: 'despesa.criar', rotulo: 'Lançar despesa', area: 'Financeiro do site' },
  { tool: 'papelaria.salvar', rotulo: 'Cadastrar ou alterar produto de papelaria', area: 'Papelaria' },
  { tool: 'codigo.commit', rotulo: 'Publicar alteração de código', area: 'Sistema', sensivel: true },
  { tool: 'deploy.publicar', rotulo: 'Disparar publicação do site', area: 'Sistema', sensivel: true },
];

// 'aprovacao' (padrão) espera o clique do dono; 'automatico' executa na hora.
export async function politicaDaAcao(env, tool) {
  const linha = await env.DB.prepare(`SELECT mode FROM mcp_tool_policy WHERE tool = ?`).bind(tool).first();
  return linha?.mode === 'automatico' ? 'automatico' : 'aprovacao';
}

export async function listarPoliticas(env) {
  const { results } = await env.DB.prepare(`SELECT tool, mode, updated_at, updated_by FROM mcp_tool_policy`).all();
  const porFerramenta = new Map((results || []).map(r => [r.tool, r]));
  return ACOES.map(acao => ({
    ...acao,
    mode: porFerramenta.get(acao.tool)?.mode === 'automatico' ? 'automatico' : 'aprovacao',
    updated_at: porFerramenta.get(acao.tool)?.updated_at || null,
  }));
}

export async function definirPolitica(env, tool, mode, quem) {
  if (!ACOES.some(a => a.tool === tool)) throw new McpError(`Ação desconhecida: ${tool}`, 'acao_desconhecida');
  if (!['aprovacao', 'automatico'].includes(mode)) throw new McpError('Modo inválido', 'campo_invalido');
  await env.DB.prepare(
    `INSERT INTO mcp_tool_policy (tool, mode, updated_by) VALUES (?, ?, ?)
     ON CONFLICT(tool) DO UPDATE SET mode = excluded.mode, updated_by = excluded.updated_by,
     updated_at = datetime('now')`
  ).bind(tool, mode, quem || '').run();
  await audit(env, 'permissao_alterada', { tool, detail: mode, subject: quem || '' });
  return { tool, mode };
}

export async function propose(env, { tool, title, summary = '', payload = {}, preview = '', requestedBy = '' }) {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO mcp_actions (id, tool, title, summary, payload, preview, requested_by, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', ?))`
  ).bind(
    id, tool, title.slice(0, 200), summary.slice(0, 1000),
    JSON.stringify(payload), preview.slice(0, 8000), requestedBy, `+${ACTION_TTL_HOURS} hours`,
  ).run();
  await env.DB.prepare(
    `UPDATE mcp_actions SET status = 'expired' WHERE status = 'pending' AND expires_at <= datetime('now')`
  ).run();
  await audit(env, 'acao_proposta', { tool, detail: title, subject: requestedBy });
  return id;
}

export async function listActions(env, { status = 'pending', limit = 20 } = {}) {
  const where = status === 'todas' ? '1=1' : 'status = ?';
  const statement = status === 'todas'
    ? env.DB.prepare(`SELECT id, tool, title, summary, preview, status, result, created_at, decided_at, decided_by, auto_executed FROM mcp_actions WHERE ${where} ORDER BY created_at DESC LIMIT ?`).bind(limit)
    : env.DB.prepare(`SELECT id, tool, title, summary, status, result, created_at, decided_at, auto_executed FROM mcp_actions WHERE ${where} ORDER BY created_at DESC LIMIT ?`).bind(status, limit);
  const { results } = await statement.all();
  return results || [];
}

// Histórico da tela do CRM, uma página por vez.
export async function historicoPaginado(env, { pagina = 1, situacao = null, porPagina = 9 } = {}) {
  const tamanho = Math.min(50, Math.max(1, Math.trunc(porPagina) || 9));
  const { results: grupos } = await env.DB.prepare(`SELECT status, COUNT(*) AS n FROM mcp_actions WHERE status <> 'pending' GROUP BY status`).all();
  const contagem = Object.fromEntries((grupos || []).map(g => [g.status, g.n]));
  const total = situacao ? contagem[situacao] || 0 : Object.values(contagem).reduce((s, n) => s + n, 0);
  const atual = Math.min(Math.max(1, Math.trunc(pagina) || 1), Math.max(1, Math.ceil(total / tamanho)));
  const { results } = await env.DB.prepare(
    `SELECT id, tool, title, summary, preview, status, result, created_at, decided_at, decided_by, auto_executed FROM mcp_actions
     WHERE status <> 'pending' AND (?1 IS NULL OR status = ?1) ORDER BY COALESCE(decided_at, created_at) DESC, id LIMIT ?2 OFFSET ?3`
  ).bind(situacao || null, tamanho, (atual - 1) * tamanho).all();
  return { historico: results || [], contagem, pagina: atual };
}

export async function getAction(env, id) {
  return env.DB.prepare(
    `SELECT id, tool, title, summary, payload, preview, status, result, requested_by, created_at, decided_at, decided_by, expires_at, auto_executed
     FROM mcp_actions WHERE id = ?`
  ).bind(id).first();
}

export async function reject(env, id, subject) {
  const action = await getAction(env, id);
  if (!action) throw new McpError('Ação não encontrada', 'nao_encontrada');
  if (action.status !== 'pending') throw new McpError(`Esta ação já está como "${action.status}"`, 'ja_decidida');
  const recusada = await env.DB.prepare(
    `UPDATE mcp_actions SET status = 'rejected', decided_at = datetime('now'), decided_by = ?, result = 'Recusada pelo proprietário'
     WHERE id = ? AND status = 'pending' AND decided_at IS NULL RETURNING id`
  ).bind(subject, id).first();
  if (!recusada) throw new McpError('Esta ação acabou de ser decidida em outro lugar', 'ja_decidida');
  await audit(env, 'acao_recusada', { tool: action.tool, detail: action.title, subject });
  return { status: 'rejected' };
}

export async function approveAndRun(env, id, subject, { previamenteAutorizada = false } = {}) {
  const action = await getAction(env, id);
  if (!action) throw new McpError('Ação não encontrada', 'nao_encontrada');
  if (action.status !== 'pending') throw new McpError(`Esta ação já está como "${action.status}"`, 'ja_decidida');
  if (!previamenteAutorizada && new Date(`${action.expires_at.replace(' ', 'T')}Z`) < new Date()) {
    await env.DB.prepare(`UPDATE mcp_actions SET status = 'expired' WHERE id = ?`).bind(id).run();
    throw new McpError('Esta proposta expirou. Peça para o assistente propor de novo.', 'expirada');
  }
  const executor = EXECUTORS[action.tool];
  if (!executor) throw new McpError(`Sem executor para "${action.tool}"`, 'sem_executor');

  // Numa lista da Manitinha, a acao que depende de outra so roda depois dela, tambem pela tela.
  const precisa = action.payload?.includes('"depende_de"') ? JSON.parse(action.payload).depende_de : null;
  if (precisa && (await getAction(env, precisa))?.status !== 'executed') {
    throw new McpError('Esta ação depende de outra da mesma lista, que ainda não foi feita', 'dependencia');
  }

  // Reserva antes de executar: a mesma proposta pode ser aprovada na conversa e
  // na tela ao mesmo tempo, e só uma das duas pode passar daqui.
  const reservada = await env.DB.prepare(
    `UPDATE mcp_actions SET decided_at = datetime('now'), decided_by = ?
     WHERE id = ? AND status = 'pending' AND decided_at IS NULL RETURNING id`
  ).bind(subject, id).first();
  if (!reservada) throw new McpError('Esta ação já está sendo executada', 'ja_decidida');

  let payload = {};
  try { payload = JSON.parse(action.payload); } catch { payload = {}; }
  let result;
  try {
    result = await executor(env, payload);
  } catch (error) {
    const message = error?.message || 'Falha ao executar';
    await env.DB.prepare(
      `UPDATE mcp_actions SET status = 'failed', decided_at = datetime('now'), decided_by = ?,
       result = ?, auto_executed = ? WHERE id = ?`
    ).bind(subject, message.slice(0, 4000), previamenteAutorizada ? 1 : 0, id).run();
    await audit(env, 'acao_falhou', { tool: action.tool, detail: message, subject });
    throw new McpError(`A ação foi aprovada mas falhou: ${message}`, 'falha_execucao');
  }
  const text = typeof result === 'string' ? result : JSON.stringify(result);
  // Já foi feita: se só a anotação falhar, tenta de novo e nunca diz que a ação falhou, para ninguém refazer.
  const anotar = async () => {
    await env.DB.prepare(
      `UPDATE mcp_actions SET status = 'executed', decided_at = datetime('now'), decided_by = ?,
       result = ?, auto_executed = ? WHERE id = ?`
    ).bind(subject, text.slice(0, 4000), previamenteAutorizada ? 1 : 0, id).run();
    await audit(env, previamenteAutorizada ? 'acao_executada_direto' : 'acao_executada',
      { tool: action.tool, detail: action.title, subject });
  };
  await anotar().catch(anotar).catch(e => console.error('[acao feita, sem anotar]', id, e?.message));
  return { status: 'executed', result };
}

// Aprovação dita na conversa. As ações sensíveis (código e publicação) só saem
// pela tela, a não ser que o dono as tenha liberado antes nas permissões.
export async function aprovarNaConversa(env, id, subject, fala) {
  const action = await getAction(env, id);
  if (!action) throw new McpError('Ação não encontrada', 'nao_encontrada');
  if (ACOES.find(a => a.tool === action.tool)?.sensivel) {
    throw new McpError(`Esta ação mexe no site no ar e só pode ser aprovada na tela: ${TELA_APROVACOES}`, 'so_na_tela');
  }
  if ((await permissoesDesligadas(env)).has(action.tool)) {
    throw new McpError('O proprietário desligou esta permissão no CRM depois da proposta. Nada foi alterado.', 'desligada');
  }
  await audit(env, 'aprovada_na_conversa', { tool: action.tool, detail: `${id}: "${fala}"`, subject });
  return { action, ...await approveAndRun(env, id, `${subject} (na conversa)`) };
}

// ───────────────────────── executores ─────────────────────────

async function salvarCliente(env, p) {
  if (p.id) {
    const existing = await env.DB.prepare(`SELECT id FROM clients WHERE id = ?`).bind(p.id).first();
    if (!existing) throw new Error(`Cliente ${p.id} não existe`);
    await env.DB.prepare(
      `UPDATE clients SET name = ?, email = ?, phone = ?, document = ?, address = ?, city = ?, state = ?,
       postal_code = ?, notes = ?, is_active = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(p.name, p.email, p.phone, p.document, p.address, p.city, p.state,
           p.postal_code, p.notes, p.is_active ? 1 : 0, p.id).run();
    return `Cliente #${p.id} atualizado: ${p.name}`;
  }
  const inserted = await env.DB.prepare(
    `INSERT INTO clients (name, email, phone, document, address, city, state, postal_code, notes, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1) RETURNING id`
  ).bind(p.name, p.email, p.phone, p.document, p.address, p.city, p.state, p.postal_code, p.notes).first();
  await env.DB.prepare(
    `INSERT INTO crm_activities (entity_type, entity_id, action, details) VALUES ('client', ?, 'criado', 'via assistente MCP')`
  ).bind(inserted.id).run();
  return `Cliente #${inserted.id} criado: ${p.name}`;
}

async function criarCobranca(env, p) {
  const inserted = await env.DB.prepare(
    `INSERT INTO cash_transactions
     (client_id, project_id, type, category, description, amount_cents, due_date, status,
      payment_method, notes, recurrence_frequency, expense_scope)
     VALUES (?, ?, 'income', ?, ?, ?, ?, 'pending', ?, ?, 'once', 'business') RETURNING id`
  ).bind(p.client_id || null, p.project_id || null, p.category, p.description,
         p.amount_cents, p.due_date, p.payment_method || '', p.notes || '').first();
  return `Cobrança #${inserted.id} criada: ${p.description} — ${centsToBRL(p.amount_cents)}, vence ${p.due_date}`;
}

async function criarDespesa(env, p) {
  const inserted = await env.DB.prepare(
    `INSERT INTO cash_transactions
     (type, category, description, amount_cents, due_date, status, payment_method, notes,
      recurrence_frequency, counterparty_name, counterparty_document, expense_scope)
     VALUES ('expense', ?, ?, ?, ?, ?, ?, ?, 'once', ?, ?, ?) RETURNING id`
  ).bind(p.category, p.description, p.amount_cents, p.due_date, p.status || 'pending',
         p.payment_method || '', p.notes || '', p.counterparty_name,
         p.counterparty_document || '', p.expense_scope || 'business').first();
  const escopo = (p.expense_scope || 'business') === 'household' ? 'pessoal' : 'empresa';
  return `Despesa #${inserted.id} (${escopo}) criada: ${p.description} — ${centsToBRL(p.amount_cents)}`;
}

async function baixarCobranca(env, p) {
  const row = await env.DB.prepare(
    `SELECT id, description, amount_cents, status FROM cash_transactions WHERE id = ? AND type = 'income'`
  ).bind(p.id).first();
  if (!row) throw new Error(`Cobrança ${p.id} não encontrada`);
  if (row.status === 'paid') throw new Error(`Cobrança #${p.id} já estava marcada como paga`);
  await env.DB.prepare(
    `UPDATE cash_transactions SET status = 'paid', paid_date = ?, payment_method = ?, updated_at = datetime('now') WHERE id = ?`
  ).bind(p.paid_date, p.payment_method || '', p.id).run();
  return `Cobrança #${p.id} baixada como paga em ${p.paid_date}: ${row.description} — ${centsToBRL(row.amount_cents)}`;
}

async function salvarProjeto(env, p) {
  if (p.id) {
    const existing = await env.DB.prepare(`SELECT id FROM design_projects WHERE id = ?`).bind(p.id).first();
    if (!existing) throw new Error(`Projeto ${p.id} não existe`);
    await env.DB.prepare(
      `UPDATE design_projects SET title = ?, service = ?, status = ?, value_cents = ?, deadline = ?,
       progress = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(p.title, p.service, p.status, p.value_cents, p.deadline || null, p.progress, p.notes || '', p.id).run();
    return `Projeto #${p.id} atualizado: ${p.title} (${p.status}, ${p.progress}%)`;
  }
  const inserted = await env.DB.prepare(
    `INSERT INTO design_projects (client_id, title, service, status, value_cents, deadline, progress, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`
  ).bind(p.client_id, p.title, p.service, p.status, p.value_cents, p.deadline || null, p.progress, p.notes || '').first();
  await env.DB.prepare(
    `INSERT INTO crm_activities (entity_type, entity_id, action, details) VALUES ('project', ?, 'criado', 'via assistente MCP')`
  ).bind(inserted.id).run();
  return `Projeto #${inserted.id} criado: ${p.title}`;
}

async function salvarPapelaria(env, p) {
  const materiais = Array.isArray(p.materials) ? p.materials : [];
  const materialCents = materiais.reduce((sum, m) => sum + Math.round(Number(m.quantity) * Number(m.unit_cost_cents)), 0);
  const totalCost = materialCents + Number(p.other_cost_cents || 0);
  let productId = p.id;
  if (productId) {
    const existing = await env.DB.prepare(`SELECT id FROM stationery_products WHERE id = ?`).bind(productId).first();
    if (!existing) throw new Error(`Produto ${productId} não existe`);
    await env.DB.prepare(
      `UPDATE stationery_products SET name = ?, notes = ?, other_cost_cents = ?, total_cost_cents = ?,
       sale_price_cents = ?, updated_at = datetime('now') WHERE id = ?`
    ).bind(p.name, p.notes || '', p.other_cost_cents || 0, totalCost, p.sale_price_cents, productId).run();
    await env.DB.prepare(`DELETE FROM stationery_product_materials WHERE product_id = ?`).bind(productId).run();
  } else {
    const inserted = await env.DB.prepare(
      `INSERT INTO stationery_products (name, notes, other_cost_cents, total_cost_cents, sale_price_cents)
       VALUES (?, ?, ?, ?, ?) RETURNING id`
    ).bind(p.name, p.notes || '', p.other_cost_cents || 0, totalCost, p.sale_price_cents).first();
    productId = inserted.id;
  }
  for (const [index, material] of materiais.entries()) {
    const line = Math.round(Number(material.quantity) * Number(material.unit_cost_cents));
    await env.DB.prepare(
      `INSERT INTO stationery_product_materials (product_id, name, quantity, unit_cost_cents, total_cost_cents, order_index)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(productId, material.name, Number(material.quantity), Number(material.unit_cost_cents), line, index).run();
  }
  const lucro = Number(p.sale_price_cents) - totalCost;
  const margem = p.sale_price_cents ? ((lucro / p.sale_price_cents) * 100).toFixed(1) : '0.0';
  return `Produto #${productId} salvo: ${p.name} — custo ${centsToBRL(totalCost)}, venda ${centsToBRL(p.sale_price_cents)}, lucro ${centsToBRL(lucro)} (${margem}%)`;
}

// ── codigo e deploy ──

function githubHeaders(env) {
  if (!env.GH_TOKEN) throw new Error('GH_TOKEN não está configurado neste Worker');
  return {
    Authorization: `Bearer ${env.GH_TOKEN}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'maninho-mcp',
    'Content-Type': 'application/json',
  };
}

export const REPO = 'maninhocriativos/maninho-criativos-links';

async function commitarCodigo(env, p) {
  const headers = githubHeaders(env);
  const branch = p.branch || 'main';
  const api = `https://api.github.com/repos/${REPO}`;

  const refResponse = await fetch(`${api}/git/ref/heads/${branch}`, { headers });
  if (!refResponse.ok) throw new Error(`Não consegui ler o branch ${branch} (HTTP ${refResponse.status})`);
  const ref = await refResponse.json();
  const baseSha = ref.object.sha;

  const commitResponse = await fetch(`${api}/git/commits/${baseSha}`, { headers });
  const baseCommit = await commitResponse.json();

  const tree = [];
  for (const file of p.files) {
    if (file.delete) { tree.push({ path: file.path, mode: '100644', type: 'blob', sha: null }); continue; }
    const blob = await fetch(`${api}/git/blobs`, {
      method: 'POST', headers,
      body: JSON.stringify({ content: file.content, encoding: 'utf-8' }),
    });
    if (!blob.ok) throw new Error(`Falha ao enviar ${file.path} (HTTP ${blob.status})`);
    tree.push({ path: file.path, mode: '100644', type: 'blob', sha: (await blob.json()).sha });
  }

  const treeResponse = await fetch(`${api}/git/trees`, {
    method: 'POST', headers,
    body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree }),
  });
  if (!treeResponse.ok) throw new Error(`Falha ao montar a árvore (HTTP ${treeResponse.status})`);
  const newTree = await treeResponse.json();

  const created = await fetch(`${api}/git/commits`, {
    method: 'POST', headers,
    body: JSON.stringify({ message: p.message, tree: newTree.sha, parents: [baseSha] }),
  });
  if (!created.ok) throw new Error(`Falha ao criar o commit (HTTP ${created.status})`);
  const newCommit = await created.json();

  const updated = await fetch(`${api}/git/refs/heads/${branch}`, {
    method: 'PATCH', headers, body: JSON.stringify({ sha: newCommit.sha, force: false }),
  });
  if (!updated.ok) throw new Error(`Falha ao mover o branch ${branch} (HTTP ${updated.status})`);

  const arquivos = p.files.map(f => f.path).join(', ');
  return `Commit ${newCommit.sha.slice(0, 7)} publicado em ${branch}: ${p.message} (${arquivos}). O CI vai aplicar migrations e publicar o site.`;
}

async function publicarDeploy(env, p) {
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID) throw new Error('CF_API_TOKEN/CF_ACCOUNT_ID não configurados neste Worker');
  const project = p.project || 'maninho-criativos-links';
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/pages/projects/${project}/deployments`,
    { method: 'POST', headers: { Authorization: `Bearer ${env.CF_API_TOKEN}` } },
  );
  const body = await response.json();
  if (!body.success) throw new Error(`Cloudflare recusou o deploy: ${JSON.stringify(body.errors)}`);
  return `Deploy do projeto ${project} iniciado (${body.result.id}). Acompanhe no painel da Cloudflare.`;
}

export const EXECUTORS = {
  'cliente.salvar': salvarCliente,
  'cobranca.criar': criarCobranca,
  'cobranca.baixar': baixarCobranca,
  'crm.lancamento.criar': criarLancamentoCrm,
  'crm.lancamento.alterar': alterarLancamentoCrm,
  'crm.cobranca.baixar': baixarCobrancaCrm,
  'crm.despesa.baixar': baixarDespesaCrm,
  'crm.mensagem.enviar': enviarMensagemCrm,
  'crm.mensagem.livre': enviarLivreCrm,
  // Mesma gravação da mensagem livre: muda só a permissão e o que a prévia mostra.
  'crm.conversa.responder': enviarLivreCrm,
  'crm.mensagem.cancelar': cancelarMensagemCrm,
  'crm.recibo.criar': criarReciboCrm,
  'crm.recibo.enviar': enviarReciboCrm,
  'crm.categoria.salvar': salvarCategoriaCrm,
  'crm.cobranca.automatica': mudarAutomaticaCrm,
  'crm.lembretes': configurarLembretes,
  'crm.cliente.salvar': salvarClienteCrm,
  'crm.cliente.etapa': mudarEtapaCrm,
  'crm.orcamento.atualizar': atualizarOrcamento,
  'crm.manitinha.aprender': guardarEnsino,
  'crm.manitinha.regra': guardarRegra,
  'crm.reuniao.marcar': marcarReuniao,
  'crm.reuniao.remarcar': remarcarReuniao,
  'crm.reuniao.cancelar': cancelarReuniao,
  'crm.email.enviar': enviarEmail,
  'crm.documento.criar': criarDocumento,
  'crm.instagram.publicar': publicarNoInstagram,
  'crm.facebook.publicar': publicarNoFacebook,
  'crm.facebook.pagina': editarDadosDaPagina,
  'crm.facebook.chamar': chamarNoMessenger,
  'crm.facebook.corrigir': corrigirPost,
  'crm.facebook.apagar': apagarOPost,
  'crm.facebook.moderar': cuidarDoComentario,
  'crm.facebook.responder': responderMessenger,
  'crm.facebook.comentar': responderComentarioFacebook,
  'crm.instagram.desmarcar': desmarcarPost,
  'crm.cobranca.retomar': retomarLembretes,
  'crm.instagram.responder': responderDirect,
  'crm.instagram.comentar': responderComentario,
  'crm.manitinha.conversa': mudarConversa,
  'crm.anuncios.criar': criarCampanha,
  'crm.anuncios.pausar': mudarAnuncio,
  'crm.anuncios.mudar': mudarAnuncio,
  'crm.anuncios.limites': mudarLimites,
  'crm.anuncios.editar': editarAnuncio,
  'crm.anuncios.publico': criarPublico,
  'crm.manitinha.vigia': mudarVigia,
  'crm.musica.tocar': tocarMusica,
  'crm.sistema.ajustar': mudarAjuste,
  'crm.sistema.permissao': mudarPermissao,
  'crm.erro.resolver': resolverErro,
  'despesa.criar': criarDespesa,
  'projeto.salvar': salvarProjeto,
  'papelaria.salvar': salvarPapelaria,
  'codigo.commit': commitarCodigo,
  'deploy.publicar': publicarDeploy,
};
