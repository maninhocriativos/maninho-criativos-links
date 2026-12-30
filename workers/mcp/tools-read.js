// Ferramentas de leitura: executam na hora, nunca alteram nada.

import { centsToBRL, manausToday, McpError, permissoesDesligadas, validarSelect } from './_shared.js';
import { COBRANCA_READ_TOOLS } from './crm-cobranca.js';
import { CRM_READ_TOOLS } from './crm.js';
import { ESCUTA_TOOLS } from './crm-escuta.js';
import { listActions, getAction } from './approvals.js';

const REPO = 'maninhocriativos/maninho-criativos-links';
const ADMIN_URL = 'https://links.maninhocriativos.com.br/admin';

function table(rows, columns) {
  if (!rows.length) return '_Nenhum registro._';
  const header = `| ${columns.map(c => c.label).join(' | ')} |`;
  const divider = `| ${columns.map(() => '---').join(' | ')} |`;
  const body = rows.map(row => `| ${columns.map(c => String(c.value(row) ?? '')).join(' | ')} |`);
  return [header, divider, ...body].join('\n');
}

const SITUACAO_COBRANCA = {
  pendentes: `t.status = 'pending'`,
  vencidas: `t.status = 'pending' AND t.due_date < date('now', '-4 hours')`,
  pagas: `t.status = 'paid'`,
  canceladas: `t.status = 'cancelled'`,
  todas: '1 = 1',
};

async function resumoGeral(env) {
  const hoje = manausToday();
  const mes = hoje.slice(0, 7);
  const [caixa, vencidas, clientes, projetos, propostas] = await Promise.all([
    env.DB.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN type='income' AND status='paid' THEN amount_cents END),0) entrou,
         COALESCE(SUM(CASE WHEN type='expense' AND status='paid' AND expense_scope='business' THEN amount_cents END),0) saiu_empresa,
         COALESCE(SUM(CASE WHEN type='expense' AND status='paid' AND expense_scope='household' THEN amount_cents END),0) saiu_pessoal
       FROM cash_transactions WHERE substr(COALESCE(paid_date, due_date),1,7) = ?`
    ).bind(mes).first(),
    env.DB.prepare(
      `SELECT COUNT(*) quantidade, COALESCE(SUM(amount_cents),0) total
       FROM cash_transactions WHERE type='income' AND status='pending' AND due_date < ?`
    ).bind(hoje).first(),
    env.DB.prepare(`SELECT COUNT(*) total FROM clients WHERE is_active = 1`).first(),
    env.DB.prepare(
      `SELECT COUNT(*) total FROM design_projects WHERE status NOT IN ('delivered','cancelled')`
    ).first(),
    env.DB.prepare(`SELECT COUNT(*) total FROM mcp_actions WHERE status = 'pending'`).first(),
  ]);
  const saldo = caixa.entrou - caixa.saiu_empresa;
  return `## Panorama da Maninho Criativos
_Referência: ${hoje} (America/Manaus)_

**Caixa do mês ${mes}**
- Entrou (recebido): ${centsToBRL(caixa.entrou)}
- Saiu (empresa): ${centsToBRL(caixa.saiu_empresa)}
- Saldo da empresa: ${centsToBRL(saldo)}
- Saiu (pessoal): ${centsToBRL(caixa.saiu_pessoal)}

**Cobranças vencidas e não pagas:** ${vencidas.quantidade} — ${centsToBRL(vencidas.total)}
**Clientes ativos:** ${clientes.total}
**Projetos em andamento:** ${projetos.total}
**Propostas aguardando aprovação do dono:** ${propostas.total}${propostas.total ? ' — veja com `listar_acoes`.' : ''}`;
}

async function relatorioFinanceiro(env, args) {
  const hoje = manausToday();
  const inicio = args.inicio || `${hoje.slice(0, 7)}-01`;
  const fim = args.fim || hoje;
  const escopo = args.escopo || 'business';
  const [totais, categorias, clientes] = await Promise.all([
    env.DB.prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN type='income' AND status='paid' THEN amount_cents END),0) recebido,
         COALESCE(SUM(CASE WHEN type='income' AND status='pending' THEN amount_cents END),0) a_receber,
         COALESCE(SUM(CASE WHEN type='expense' AND status='paid' THEN amount_cents END),0) pago,
         COALESCE(SUM(CASE WHEN type='expense' AND status='pending' THEN amount_cents END),0) a_pagar
       FROM cash_transactions
       WHERE COALESCE(paid_date, due_date) BETWEEN ? AND ?
         AND (type = 'income' OR expense_scope = ?)`
    ).bind(inicio, fim, escopo).first(),
    env.DB.prepare(
      `SELECT type, category, COUNT(*) quantidade, SUM(amount_cents) total
       FROM cash_transactions
       WHERE COALESCE(paid_date, due_date) BETWEEN ? AND ?
         AND (type = 'income' OR expense_scope = ?)
       GROUP BY type, category ORDER BY total DESC LIMIT 25`
    ).bind(inicio, fim, escopo).all().then(r => r.results),
    env.DB.prepare(
      `SELECT c.name, COUNT(t.id) lancamentos, SUM(t.amount_cents) total
       FROM cash_transactions t JOIN clients c ON c.id = t.client_id
       WHERE t.type='income' AND COALESCE(t.paid_date, t.due_date) BETWEEN ? AND ?
       GROUP BY c.id ORDER BY total DESC LIMIT 10`
    ).bind(inicio, fim).all().then(r => r.results),
  ]);
  const escopoLabel = escopo === 'household' ? 'despesas pessoais' : 'despesas da empresa';
  return `## Relatório financeiro — ${inicio} a ${fim}
_Receita é sempre da empresa; as despesas estão filtradas por: ${escopoLabel}._

| | Realizado | Em aberto |
| --- | --- | --- |
| Entradas | ${centsToBRL(totais.recebido)} | ${centsToBRL(totais.a_receber)} |
| Saídas | ${centsToBRL(totais.pago)} | ${centsToBRL(totais.a_pagar)} |
| **Saldo realizado** | **${centsToBRL(totais.recebido - totais.pago)}** | |

### Por categoria
${table(categorias, [
    { label: 'Tipo', value: r => r.type === 'income' ? 'Entrada' : 'Saída' },
    { label: 'Categoria', value: r => r.category },
    { label: 'Qtd', value: r => r.quantidade },
    { label: 'Total', value: r => centsToBRL(r.total) },
  ])}

### Maiores clientes do período
${table(clientes, [
    { label: 'Cliente', value: r => r.name },
    { label: 'Lançamentos', value: r => r.lancamentos },
    { label: 'Total', value: r => centsToBRL(r.total) },
  ])}`;
}

async function listarCobrancas(env, args) {
  const situacao = args.situacao || 'pendentes';
  const where = SITUACAO_COBRANCA[situacao];
  if (!where) throw new McpError(`Situação inválida: ${situacao}`, 'campo_invalido');
  const limite = Math.min(Number(args.limite) || 30, 100);
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.description, t.amount_cents, t.due_date, t.paid_date, t.status, t.category,
            c.name AS cliente, t.payment_url
     FROM cash_transactions t LEFT JOIN clients c ON c.id = t.client_id
     WHERE t.type = 'income' AND ${where}
     ORDER BY t.due_date ASC LIMIT ?`
  ).bind(limite).all();
  const hoje = manausToday();
  const total = results.reduce((sum, r) => sum + r.amount_cents, 0);
  return `## Cobranças — ${situacao} (${results.length}, total ${centsToBRL(total)})

${table(results, [
    { label: '#', value: r => r.id },
    { label: 'Cliente', value: r => r.cliente || '—' },
    { label: 'Descrição', value: r => r.description },
    { label: 'Valor', value: r => centsToBRL(r.amount_cents) },
    { label: 'Vence', value: r => r.due_date + (r.status === 'pending' && r.due_date < hoje ? ' (vencida)' : '') },
    { label: 'Situação', value: r => r.status },
    { label: 'Link', value: r => r.payment_url ? 'sim' : '—' },
  ])}`;
}

async function listarClientes(env, args) {
  const termo = (args.busca || '').trim();
  const busca = `%${termo}%`;
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.name, c.email, c.phone, c.document, c.city, c.state, c.is_active,
            (SELECT COUNT(*) FROM cash_transactions t WHERE t.client_id = c.id AND t.type='income' AND t.status='pending') abertas
     FROM clients c
     WHERE ? = '' OR c.name LIKE ? OR c.email LIKE ? OR c.document LIKE ?
     ORDER BY c.is_active DESC, c.name COLLATE NOCASE LIMIT ?`
  ).bind(termo, busca, busca, busca, Math.min(Number(args.limite) || 50, 200)).all();
  return `## Clientes (${results.length})

${table(results, [
    { label: '#', value: r => r.id },
    { label: 'Nome', value: r => r.name },
    { label: 'E-mail', value: r => r.email || '—' },
    { label: 'Telefone', value: r => r.phone || '—' },
    { label: 'Cidade', value: r => [r.city, r.state].filter(Boolean).join('/') || '—' },
    { label: 'Ativo', value: r => r.is_active ? 'sim' : 'não' },
    { label: 'Cobranças abertas', value: r => r.abertas },
  ])}`;
}

async function detalheCliente(env, args) {
  const cliente = args.id
    ? await env.DB.prepare(`SELECT * FROM clients WHERE id = ?`).bind(args.id).first()
    : await env.DB.prepare(`SELECT * FROM clients WHERE name LIKE ? ORDER BY is_active DESC LIMIT 1`)
        .bind(`%${(args.busca || '').trim()}%`).first();
  if (!cliente) throw new McpError('Cliente não encontrado', 'nao_encontrado');
  const [contatos, projetos, lancamentos] = await Promise.all([
    env.DB.prepare(
      `SELECT type, value, contact_name, is_primary FROM client_contacts
       WHERE client_id = ? ORDER BY is_primary DESC, sort_order`
    ).bind(cliente.id).all().then(r => r.results),
    env.DB.prepare(
      `SELECT id, title, service, status, value_cents, deadline, progress FROM design_projects
       WHERE client_id = ? ORDER BY id DESC LIMIT 20`
    ).bind(cliente.id).all().then(r => r.results),
    env.DB.prepare(
      `SELECT id, description, amount_cents, due_date, status FROM cash_transactions
       WHERE client_id = ? AND type='income' ORDER BY due_date DESC LIMIT 20`
    ).bind(cliente.id).all().then(r => r.results),
  ]);
  const aberto = lancamentos.filter(l => l.status === 'pending').reduce((s, l) => s + l.amount_cents, 0);
  return `## ${cliente.name} (cliente #${cliente.id})
- E-mail: ${cliente.email || '—'} · Telefone: ${cliente.phone || '—'}
- Documento: ${cliente.document || '—'}
- Endereço: ${[cliente.address, cliente.city, cliente.state, cliente.postal_code].filter(Boolean).join(', ') || '—'}
- Situação: ${cliente.is_active ? 'ativo' : 'inativo'}
- **Em aberto: ${centsToBRL(aberto)}**
${cliente.notes ? `- Observações: ${cliente.notes}` : ''}

### Contatos
${table(contatos, [
    { label: 'Tipo', value: r => r.type === 'email' ? 'E-mail' : 'Telefone' },
    { label: 'Valor', value: r => r.value },
    { label: 'Responsável', value: r => r.contact_name },
    { label: 'Principal', value: r => r.is_primary ? 'sim' : '' },
  ])}

### Projetos
${table(projetos, [
    { label: '#', value: r => r.id },
    { label: 'Título', value: r => r.title },
    { label: 'Serviço', value: r => r.service },
    { label: 'Status', value: r => r.status },
    { label: 'Valor', value: r => centsToBRL(r.value_cents) },
    { label: 'Prazo', value: r => r.deadline || '—' },
    { label: '%', value: r => r.progress },
  ])}

### Lançamentos
${table(lancamentos, [
    { label: '#', value: r => r.id },
    { label: 'Descrição', value: r => r.description },
    { label: 'Valor', value: r => centsToBRL(r.amount_cents) },
    { label: 'Vence', value: r => r.due_date },
    { label: 'Situação', value: r => r.status },
  ])}`;
}

async function listarProjetos(env, args) {
  const status = args.status || 'todos';
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.title, p.service, p.status, p.value_cents, p.deadline, p.progress, c.name AS cliente
     FROM design_projects p LEFT JOIN clients c ON c.id = p.client_id
     WHERE ? = 'todos' OR p.status = ?
     ORDER BY CASE WHEN p.deadline IS NULL THEN 1 ELSE 0 END, p.deadline, p.id DESC LIMIT 100`
  ).bind(status, status).all();
  return `## Projetos — ${status} (${results.length})

${table(results, [
    { label: '#', value: r => r.id },
    { label: 'Cliente', value: r => r.cliente || '—' },
    { label: 'Título', value: r => r.title },
    { label: 'Serviço', value: r => r.service },
    { label: 'Status', value: r => r.status },
    { label: 'Valor', value: r => centsToBRL(r.value_cents) },
    { label: 'Prazo', value: r => r.deadline || '—' },
    { label: '%', value: r => r.progress },
  ])}`;
}

async function listarRecibos(env, args) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM receipt_emails ORDER BY id DESC LIMIT ?`
  ).bind(Math.min(Number(args.limite) || 25, 100)).all();
  if (!results.length) return '## Recibos\n\n_Nenhum recibo emitido ainda._';
  const colunas = new Set(Object.keys(results[0]));
  const pick = (row, ...nomes) => {
    for (const nome of nomes) if (colunas.has(nome) && row[nome] != null && row[nome] !== '') return row[nome];
    return '—';
  };
  return `## Recibos (${results.length})

${table(results, [
    { label: '#', value: r => r.id },
    { label: 'Para', value: r => pick(r, 'client_name', 'recipient_name', 'name', 'to_email', 'email') },
    { label: 'Valor', value: r => centsToBRL(pick(r, 'amount_cents') === '—' ? 0 : pick(r, 'amount_cents')) },
    { label: 'Descrição', value: r => String(pick(r, 'description', 'reference', 'notes')).slice(0, 60) },
    { label: 'Emitido', value: r => String(pick(r, 'created_at', 'issued_at')).slice(0, 10) },
    { label: 'Situação', value: r => pick(r, 'status', 'sent_at') },
  ])}`;
}

async function listarPapelaria(env, args) {
  const termo = (args.busca || '').trim();
  const busca = `%${termo}%`;
  const { results } = await env.DB.prepare(
    `SELECT id, name, notes, other_cost_cents, total_cost_cents, sale_price_cents, is_active
     FROM stationery_products WHERE ? = '' OR name LIKE ?
     ORDER BY is_active DESC, name COLLATE NOCASE LIMIT 100`
  ).bind(termo, busca).all();
  if (!results.length) return '## Produtos de papelaria\n\n_Nenhum produto cadastrado ainda._';
  const materiais = await env.DB.prepare(
    `SELECT product_id, name, quantity, unit_cost_cents, total_cost_cents
     FROM stationery_product_materials ORDER BY product_id, order_index`
  ).all().then(r => r.results);
  const porProduto = new Map();
  for (const material of materiais) {
    if (!porProduto.has(material.product_id)) porProduto.set(material.product_id, []);
    porProduto.get(material.product_id).push(material);
  }
  const blocos = results.map(p => {
    const lucro = p.sale_price_cents - p.total_cost_cents;
    const margem = p.sale_price_cents ? ((lucro / p.sale_price_cents) * 100).toFixed(1) : '0.0';
    const lista = (porProduto.get(p.id) || [])
      .map(m => `  - ${m.name}: ${m.quantity} x ${centsToBRL(m.unit_cost_cents)} = ${centsToBRL(m.total_cost_cents)}`)
      .join('\n');
    return `### #${p.id} ${p.name}${p.is_active ? '' : ' _(inativo)_'}
- Custo total: ${centsToBRL(p.total_cost_cents)} (outros custos: ${centsToBRL(p.other_cost_cents)})
- Preço de venda: ${centsToBRL(p.sale_price_cents)}
- Lucro: ${centsToBRL(lucro)} — margem ${margem}%
${lista ? `- Materiais:\n${lista}` : '- Sem materiais cadastrados'}`;
  });
  return `## Produtos de papelaria (${results.length})\n\n${blocos.join('\n\n')}`;
}


// Contas, sessões, códigos e tokens. O Hub inteiro fica fora.
const TABELAS_COM_SEGREDO = /admin_(users|sessions|login)|mcp_(oauth|sessions|login)|hub_|rate_limits|sqlite_|pragma/i;

async function consultarBanco(env, args) {
  const sql = validarSelect(args.sql);
  if (TABELAS_COM_SEGREDO.test(sql)) {
    throw new McpError('Esta tabela guarda senhas, códigos ou tokens e não pode ser consultada.', 'tabela_bloqueada');
  }
  const fora = await permissoesDesligadas(env);
  if (fora.has('ler.site.dados') || (fora.has('ler.crm.orcamentos') && /leads/i.test(sql))) {
    throw new McpError('O proprietário desligou o acesso a estes dados nas permissões.', 'desligada');
  }
  const { results } = await env.DB.prepare(`SELECT * FROM (${sql}) LIMIT 200`).all();
  if (!results.length) return '_A consulta não retornou linhas._';
  const colunas = Object.keys(results[0]);
  return `**${results.length} linha(s)**\n\n${table(results, colunas.map(c => ({ label: c, value: r => r[c] })))}`;
}

async function esquemaBanco(env, args) {
  const tabela = (args.tabela || '').trim();
  if (tabela) {
    const row = await env.DB.prepare(
      `SELECT sql FROM sqlite_master WHERE type='table' AND name = ?`
    ).bind(tabela).first();
    if (!row) throw new McpError(`Tabela "${tabela}" não existe`, 'nao_encontrada');
    return `## ${tabela}\n\n\`\`\`sql\n${row.sql}\n\`\`\``;
  }
  const { results } = await env.DB.prepare(
    `SELECT name FROM sqlite_master WHERE type='table'
       AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\'
     ORDER BY name`
  ).all();
  return `## Tabelas do banco maninho-links-db

${results.map(r => `- ${r.name}`).join('\n')}

Peça o detalhe de uma delas informando o nome em \`esquema_banco\`.`;
}

async function githubGet(env, path) {
  if (!env.GH_TOKEN) throw new McpError('GH_TOKEN não está configurado neste Worker', 'sem_credencial');
  const response = await fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, {
    headers: {
      Authorization: `Bearer ${env.GH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'maninho-mcp',
    },
  });
  if (response.status === 404) throw new McpError(`Caminho não encontrado no repositório: ${path}`, 'nao_encontrado');
  if (!response.ok) throw new McpError(`GitHub respondeu HTTP ${response.status}`, 'github_erro');
  return response.json();
}

async function listarArquivos(env, args) {
  const caminho = String(args.caminho || '').replace(/^\/+|\/+$/g, '');
  const data = await githubGet(env, caminho);
  if (!Array.isArray(data)) throw new McpError(`${caminho} é um arquivo; use ler_arquivo_codigo`, 'campo_invalido');
  const itens = data.map(item =>
    `- [${item.type === 'dir' ? 'pasta' : 'arquivo'}] ${item.path}${item.type === 'file' ? ` (${item.size} bytes)` : ''}`);
  return `## ${caminho || 'raiz'} — ${REPO}\n\n${itens.join('\n')}`;
}

function decodeBase64Utf8(value) {
  const binary = atob(String(value).replace(/\s+/g, ''));
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

async function lerArquivo(env, args) {
  const caminho = String(args.caminho || '').replace(/^\/+/, '');
  if (!caminho) throw new McpError('Informe o caminho do arquivo', 'campo_ausente');
  const data = await githubGet(env, caminho);
  if (Array.isArray(data)) throw new McpError(`${caminho} é uma pasta; use listar_arquivos_codigo`, 'campo_invalido');
  if (data.size > 400_000) throw new McpError(`Arquivo grande demais (${data.size} bytes)`, 'arquivo_grande');
  return `## ${caminho}
_${data.size} bytes · sha ${String(data.sha).slice(0, 7)}_

\`\`\`
${decodeBase64Utf8(data.content)}
\`\`\``;
}

async function statusSistema(env) {
  const [migracoes, pendentes, eventos] = await Promise.all([
    env.DB.prepare(`SELECT name FROM d1_migrations ORDER BY id DESC LIMIT 5`).all()
      .then(r => r.results).catch(() => []),
    env.DB.prepare(`SELECT COUNT(*) total FROM mcp_actions WHERE status='pending'`).first(),
    env.DB.prepare(`SELECT kind, tool, detail, created_at FROM mcp_audit ORDER BY id DESC LIMIT 10`)
      .all().then(r => r.results),
  ]);
  let deploys = '_CF_API_TOKEN não configurado neste Worker._';
  if (env.CF_API_TOKEN && env.CF_ACCOUNT_ID) {
    try {
      const response = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/pages/projects/maninho-criativos-links/deployments?per_page=3`,
        { headers: { Authorization: `Bearer ${env.CF_API_TOKEN}` } },
      );
      const body = await response.json();
      deploys = (body.result || []).map(d =>
        `- ${String(d.created_on).slice(0, 19).replace('T', ' ')} · ${String(d.deployment_trigger?.metadata?.commit_hash || '').slice(0, 7) || 'manual'} · ${d.latest_stage?.status}`
      ).join('\n') || '_Nenhum deploy encontrado._';
    } catch (error) {
      deploys = `_Falha ao consultar a Cloudflare: ${error.message}_`;
    }
  }
  return `## Status do sistema
_Hoje em Manaus: ${manausToday()}_

### Últimas migrations aplicadas
${migracoes.map(m => `- ${m.name}`).join('\n') || '_indisponível_'}

### Últimos deploys do site
${deploys}

### Fila de aprovação
Propostas pendentes: **${pendentes.total}**

### Últimos eventos do assistente
${eventos.map(a => `- ${a.created_at} · ${a.kind}${a.tool ? ` (${a.tool})` : ''}${a.detail ? ` — ${a.detail}` : ''}`).join('\n') || '_nada registrado ainda_'}`;
}

async function listarAcoes(env, args) {
  const situacao = args.situacao || 'pending';
  const acoes = await listActions(env, { status: situacao, limit: Math.min(Number(args.limite) || 20, 50) });
  if (!acoes.length) return `_Nenhuma ação com situação "${situacao}"._`;
  const linhas = acoes.map(a => `### ${a.title}
- id: \`${a.id}\`
- ferramenta: ${a.tool} · situação: **${a.status}**
- criada: ${a.created_at}${a.decided_at ? ` · decidida: ${a.decided_at}` : ''}
${a.summary ? `- ${a.summary}` : ''}${a.result ? `\n- resultado: ${a.result}` : ''}`);
  return `## Ações (${situacao}) — ${acoes.length}\n\n${linhas.join('\n\n')}`;
}

async function detalheAcao(env, args) {
  const acao = await getAction(env, String(args.id || ''));
  if (!acao) throw new McpError('Ação não encontrada', 'nao_encontrada');
  return `## ${acao.title}
- id: \`${acao.id}\`
- ferramenta: ${acao.tool}
- situação: **${acao.status}**
- criada: ${acao.created_at} · expira: ${acao.expires_at}
${acao.decided_at ? `- decidida em ${acao.decided_at} por ${acao.decided_by}` : ''}
${acao.result ? `- resultado: ${acao.result}` : ''}

### O que foi proposto
${acao.summary}

${acao.preview ? `### Prévia\n\n\`\`\`\n${acao.preview}\n\`\`\`` : ''}`;
}

// Compatibilidade com o modo de pesquisa do ChatGPT.
async function search(env, args) {
  const termo = `%${String(args.query || '').trim()}%`;
  const [clientes, projetos, lancamentos, produtos] = await Promise.all([
    env.DB.prepare(`SELECT id, name FROM clients WHERE name LIKE ? OR email LIKE ? OR document LIKE ? LIMIT 10`)
      .bind(termo, termo, termo).all().then(r => r.results),
    env.DB.prepare(`SELECT id, title FROM design_projects WHERE title LIKE ? OR service LIKE ? LIMIT 10`)
      .bind(termo, termo).all().then(r => r.results),
    env.DB.prepare(`SELECT id, description FROM cash_transactions WHERE description LIKE ? OR category LIKE ? LIMIT 10`)
      .bind(termo, termo).all().then(r => r.results),
    env.DB.prepare(`SELECT id, name FROM stationery_products WHERE name LIKE ? LIMIT 10`)
      .bind(termo).all().then(r => r.results),
  ]);
  const results = [
    ...clientes.map(r => ({ id: `cliente:${r.id}`, title: `Cliente: ${r.name}`, url: `${ADMIN_URL}#clients` })),
    ...projetos.map(r => ({ id: `projeto:${r.id}`, title: `Projeto: ${r.title}`, url: `${ADMIN_URL}#projects` })),
    ...lancamentos.map(r => ({ id: `lancamento:${r.id}`, title: `Lançamento: ${r.description}`, url: `${ADMIN_URL}#cash` })),
    ...produtos.map(r => ({ id: `papelaria:${r.id}`, title: `Papelaria: ${r.name}`, url: `${ADMIN_URL}#stationery` })),
  ];
  return {
    structured: { results },
    text: results.length ? results.map(r => `- ${r.title} (\`${r.id}\`)`).join('\n') : '_Nada encontrado._',
  };
}

async function fetchItem(env, args) {
  const bruto = String(args.id || '');
  const separador = bruto.indexOf(':');
  const tipo = separador === -1 ? '' : bruto.slice(0, separador);
  const id = Number(bruto.slice(separador + 1));
  if (tipo === 'cliente') return detalheCliente(env, { id });
  if (tipo === 'projeto') {
    const row = await env.DB.prepare(`SELECT * FROM design_projects WHERE id = ?`).bind(id).first();
    if (!row) throw new McpError('Projeto não encontrado', 'nao_encontrado');
    return `## Projeto #${row.id} — ${row.title}
- Serviço: ${row.service}
- Status: ${row.status} (${row.progress}%)
- Valor: ${centsToBRL(row.value_cents)}
- Prazo: ${row.deadline || '—'}
- Observações: ${row.notes || '—'}`;
  }
  if (tipo === 'lancamento') {
    const row = await env.DB.prepare(`SELECT * FROM cash_transactions WHERE id = ?`).bind(id).first();
    if (!row) throw new McpError('Lançamento não encontrado', 'nao_encontrado');
    return `## Lançamento #${row.id}
- ${row.type === 'income' ? 'Entrada' : 'Saída'} · ${row.category}
- ${row.description}
- Valor: ${centsToBRL(row.amount_cents)}
- Vence: ${row.due_date} · Situação: ${row.status}${row.paid_date ? ` · Pago em ${row.paid_date}` : ''}`;
  }
  if (tipo === 'papelaria') {
    const row = await env.DB.prepare(`SELECT name FROM stationery_products WHERE id = ?`).bind(id).first();
    if (!row) throw new McpError('Produto não encontrado', 'nao_encontrado');
    return listarPapelaria(env, { busca: row.name });
  }
  throw new McpError('Identificador desconhecido. Use um id devolvido por search.', 'campo_invalido');
}

export const READ_TOOLS = [
  {
    name: 'resumo_geral',
    title: 'Panorama do negócio',
    description: '[Site de links] Panorama do banco do site e painel: caixa do mês, cobranças vencidas, clientes ativos, projetos em andamento e quantas propostas aguardam aprovação. Não inclui o CRM: para ele use crm_resumo_financeiro.',
    inputSchema: { type: 'object', properties: {} },
    handler: resumoGeral,
  },
  {
    name: 'relatorio_financeiro',
    title: 'Relatório financeiro',
    description: '[Site de links] Entradas e saídas do painel do site em um período, com quebra por categoria e maiores clientes. Datas no formato AAAA-MM-DD; sem datas usa o mês corrente.',
    inputSchema: {
      type: 'object',
      properties: {
        inicio: { type: 'string', description: 'Data inicial AAAA-MM-DD' },
        fim: { type: 'string', description: 'Data final AAAA-MM-DD' },
        escopo: { type: 'string', enum: ['business', 'household'], description: 'business = despesas da empresa (padrão); household = despesas pessoais' },
      },
    },
    handler: relatorioFinanceiro,
  },
  {
    name: 'listar_cobrancas',
    title: 'Cobranças',
    description: '[Site de links] Lista as cobranças lançadas no painel do site: pendentes, vencidas, pagas, canceladas ou todas. As cobranças do CRM são outras: use crm_listar_cobrancas.',
    inputSchema: {
      type: 'object',
      properties: {
        situacao: { type: 'string', enum: ['pendentes', 'vencidas', 'pagas', 'canceladas', 'todas'] },
        limite: { type: 'integer', description: 'Máximo de linhas (até 100)' },
      },
    },
    handler: listarCobrancas,
  },
  {
    name: 'listar_clientes',
    title: 'Clientes',
    description: '[Site de links] Lista os clientes do painel do site (os do CRM estão em crm_listar_clientes), com filtro opcional por nome, e-mail ou documento.',
    inputSchema: { type: 'object', properties: { busca: { type: 'string' }, limite: { type: 'integer' } } },
    handler: listarClientes,
  },
  {
    name: 'detalhe_cliente',
    title: 'Ficha do cliente',
    description: '[Site de links] Ficha completa de um cliente do painel do site: dados, contatos, projetos, lançamentos e total em aberto. Informe o id ou um trecho do nome.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' }, busca: { type: 'string' } } },
    handler: detalheCliente,
  },
  {
    name: 'listar_projetos',
    title: 'Projetos',
    description: '[Site de links] Lista projetos de design por status: briefing, creation, review, approved, delivered, paused, cancelled ou todos.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['todos', 'briefing', 'creation', 'review', 'approved', 'delivered', 'paused', 'cancelled'] },
      },
    },
    handler: listarProjetos,
  },
  {
    name: 'listar_recibos',
    title: 'Recibos',
    description: '[Site de links] Lista os recibos emitidos pelo painel do site (os do CRM estão em crm_listar_recibos), com destinatário, valor e situação do envio.',
    inputSchema: { type: 'object', properties: { limite: { type: 'integer' } } },
    handler: listarRecibos,
  },
  {
    name: 'listar_papelaria',
    title: 'Produtos de papelaria',
    description: '[Site de links] Produtos de papelaria com materiais, custo total, preço de venda, lucro e margem.',
    inputSchema: { type: 'object', properties: { busca: { type: 'string' } } },
    handler: listarPapelaria,
  },
  {
    name: 'consultar_banco',
    title: 'Consulta SQL (somente leitura)',
    description: '[Site de links] Roda uma consulta SELECT no banco do site e painel (maninho-links-db). Para o CRM use crm_consultar_banco. Recusa qualquer comando de escrita. Use esquema_banco antes para saber as colunas.',
    inputSchema: {
      type: 'object',
      properties: { sql: { type: 'string', description: 'Consulta começando por SELECT ou WITH' } },
      required: ['sql'],
    },
    handler: consultarBanco,
  },
  {
    name: 'esquema_banco',
    title: 'Esquema do banco',
    description: '[Site de links] Lista as tabelas do banco do site e painel ou mostra o CREATE TABLE de uma delas.',
    inputSchema: { type: 'object', properties: { tabela: { type: 'string' } } },
    handler: esquemaBanco,
  },
  {
    name: 'listar_arquivos_codigo',
    title: 'Arquivos do repositório',
    description: 'Lista arquivos e pastas do repositório do sistema no GitHub. Caminho vazio lista a raiz.',
    inputSchema: { type: 'object', properties: { caminho: { type: 'string' } } },
    handler: listarArquivos,
  },
  {
    name: 'ler_arquivo_codigo',
    title: 'Ler arquivo do repositório',
    description: 'Lê o conteúdo de um arquivo do repositório no GitHub, no branch main.',
    inputSchema: { type: 'object', properties: { caminho: { type: 'string' } }, required: ['caminho'] },
    handler: lerArquivo,
  },
  {
    name: 'status_sistema',
    title: 'Status do sistema',
    description: 'Migrations aplicadas, últimos deploys do site, fila de aprovação e últimos eventos do assistente.',
    inputSchema: { type: 'object', properties: {} },
    handler: statusSistema,
  },
  {
    name: 'listar_acoes',
    title: 'Fila de aprovação',
    description: 'Lista as ações propostas e o estado de cada uma: pending, executed, rejected, failed, expired ou todas.',
    inputSchema: {
      type: 'object',
      properties: {
        situacao: { type: 'string', enum: ['pending', 'executed', 'rejected', 'failed', 'expired', 'todas'] },
        limite: { type: 'integer' },
      },
    },
    handler: listarAcoes,
  },
  {
    name: 'detalhe_acao',
    title: 'Detalhe de uma ação',
    description: 'Mostra tudo que foi proposto numa ação e em que pé ela está.',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: detalheAcao,
  },
  {
    name: 'search',
    title: 'Buscar no sistema',
    description: '[Site de links] Busca livre, só no banco do site, por clientes, projetos, lançamentos e produtos. Devolve identificadores para usar em fetch.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    handler: search,
  },
  {
    name: 'fetch',
    title: 'Abrir item',
    description: 'Abre um item pelo identificador devolvido por search (por exemplo cliente:3).',
    inputSchema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    handler: fetchItem,
  },
  ...CRM_READ_TOOLS,
  ...COBRANCA_READ_TOOLS,
  ...ESCUTA_TOOLS,
];
