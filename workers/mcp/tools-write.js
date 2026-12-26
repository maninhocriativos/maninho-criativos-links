// Ferramentas de escrita. O padrao e nao alterar nada: registram a proposta na
// fila e devolvem o link para o dono aprovar, e quem executa de fato e o
// executor em approvals.js, depois do clique dele.
//
// A excecao e a acao que o dono autorizou previamente no painel: essa sai na
// hora, pelo mesmo executor, e fica marcada como auto_executed na trilha.

import {
  centsToBRL, McpError, oneOf, requireCents, requireDate, requireText,
} from './_shared.js';
import { approveAndRun, politicaDaAcao, propose } from './approvals.js';
import { FORMAS_PAGAMENTO, prepararBaixa, reais } from './crm.js';

function painel(env) {
  return `${env.PUBLIC_MCP_URL || 'https://mcp.maninhocriativos.com.br'}/aprovacoes`;
}

async function registrar(env, session, { tool, title, summary, payload, preview }) {
  const quem = session?.subject || 'assistente';
  const id = await propose(env, { tool, title, summary, payload, preview, requestedBy: quem });

  // Se o dono já autorizou previamente este tipo de ação, ela sai na hora.
  // Continua registrada e auditada: muda só quem deu o aval, e quando.
  if (await politicaDaAcao(env, tool) === 'automatico') {
    try {
      const { result } = await approveAndRun(env, id, `${quem} (autorização prévia)`, { previamenteAutorizada: true });
      return `## Feito

**${title}**

${result}

${preview ? `\`\`\`\n${preview}\n\`\`\`\n` : ''}
- id da ação: \`${id}\`
- Executado na hora porque o proprietário autorizou esta ação previamente no painel.
- Ele pode rever tudo em ${painel(env)} e desligar a autorização quando quiser.`;
    } catch (error) {
      return `## Não deu certo

**${title}**

Esta ação estava autorizada para execução direta, mas falhou: ${error.message}

- id da ação: \`${id}\`
- Nada foi alterado. Veja ${painel(env)} para o detalhe.`;
    }
  }

  return `## Proposta registrada — aguardando sua aprovação

**${title}**

${summary}

${preview ? `\`\`\`\n${preview}\n\`\`\`\n` : ''}
- id da ação: \`${id}\`
- **Nada foi alterado no sistema ainda.**

Abra ${painel(env)} para conferir e aprovar ou recusar. A proposta expira em 72 horas.
Depois da sua decisão, consulte o resultado com \`detalhe_acao\` usando o id acima.`;
}

async function clienteExiste(env, id) {
  const row = await env.DB.prepare(`SELECT id, name FROM clients WHERE id = ?`).bind(id).first();
  if (!row) throw new McpError(`Cliente #${id} não existe. Use listar_clientes para achar o id certo.`, 'nao_encontrado');
  return row;
}

async function proporCliente(env, args, session) {
  const id = args.id ? Number(args.id) : 0;
  const atual = id ? await clienteExiste(env, id) : null;
  const payload = {
    id: id || null,
    name: requireText(args.nome, 'nome', { max: 150 }),
    email: requireText(args.email, 'email', { max: 254, required: false }),
    phone: requireText(args.telefone, 'telefone', { max: 40, required: false }),
    document: requireText(args.documento, 'documento', { max: 32, required: false }),
    address: requireText(args.endereco, 'endereco', { max: 200, required: false }),
    city: requireText(args.cidade, 'cidade', { max: 80, required: false }),
    state: requireText(args.estado, 'estado', { max: 2, required: false }),
    postal_code: requireText(args.cep, 'cep', { max: 9, required: false }),
    notes: requireText(args.observacoes, 'observacoes', { max: 1000, required: false }),
    is_active: args.ativo === false ? 0 : 1,
  };
  const preview = [
    `Nome:       ${payload.name}`,
    `E-mail:     ${payload.email || '(vazio)'}`,
    `Telefone:   ${payload.phone || '(vazio)'}`,
    `Documento:  ${payload.document || '(vazio)'}`,
    `Endereço:   ${[payload.address, payload.city, payload.state, payload.postal_code].filter(Boolean).join(', ') || '(vazio)'}`,
    `Ativo:      ${payload.is_active ? 'sim' : 'não'}`,
    payload.notes ? `Observações: ${payload.notes}` : '',
  ].filter(Boolean).join('\n');
  return registrar(env, session, {
    tool: 'cliente.salvar',
    title: id ? `Atualizar cliente #${id} (${atual.name})` : `Cadastrar cliente "${payload.name}"`,
    summary: id
      ? `Altera os dados do cliente #${id}, hoje gravado como "${atual.name}".`
      : 'Cria um novo cliente no CRM.',
    payload, preview,
  });
}

async function proporCobranca(env, args, session) {
  const payload = {
    client_id: args.cliente_id ? Number(args.cliente_id) : null,
    project_id: args.projeto_id ? Number(args.projeto_id) : null,
    category: requireText(args.categoria, 'categoria', { max: 60 }),
    description: requireText(args.descricao, 'descricao', { max: 200 }),
    amount_cents: requireCents(args.valor_centavos, 'valor_centavos'),
    due_date: requireDate(args.vencimento, 'vencimento'),
    payment_method: requireText(args.forma_pagamento, 'forma_pagamento', { max: 60, required: false }),
    notes: requireText(args.observacoes, 'observacoes', { max: 1000, required: false }),
  };
  let cliente = null;
  if (payload.client_id) cliente = await clienteExiste(env, payload.client_id);
  const preview = [
    `Tipo:       Entrada (cobrança)`,
    `Cliente:    ${cliente ? `#${cliente.id} ${cliente.name}` : '(sem cliente vinculado)'}`,
    `Descrição:  ${payload.description}`,
    `Categoria:  ${payload.category}`,
    `Valor:      ${centsToBRL(payload.amount_cents)}  (${payload.amount_cents} centavos)`,
    `Vencimento: ${payload.due_date}`,
    `Situação:   pendente`,
    payload.notes ? `Observações: ${payload.notes}` : '',
  ].filter(Boolean).join('\n');
  return registrar(env, session, {
    tool: 'cobranca.criar',
    title: `Criar cobrança de ${centsToBRL(payload.amount_cents)}${cliente ? ` para ${cliente.name}` : ''}`,
    summary: `Lança uma entrada pendente de ${centsToBRL(payload.amount_cents)} com vencimento em ${payload.due_date}.`,
    payload, preview,
  });
}

async function proporBaixaCobranca(env, args, session) {
  const id = Number(args.id);
  if (!Number.isInteger(id) || id <= 0) throw new McpError('Informe o id da cobrança', 'campo_invalido');
  const row = await env.DB.prepare(
    `SELECT t.id, t.description, t.amount_cents, t.due_date, t.status, c.name AS cliente
     FROM cash_transactions t LEFT JOIN clients c ON c.id = t.client_id
     WHERE t.id = ? AND t.type = 'income'`
  ).bind(id).first();
  if (!row) throw new McpError(`Cobrança #${id} não encontrada`, 'nao_encontrado');
  if (row.status === 'paid') throw new McpError(`A cobrança #${id} já está marcada como paga`, 'ja_paga');
  const payload = {
    id,
    paid_date: requireDate(args.data_pagamento, 'data_pagamento'),
    payment_method: requireText(args.forma_pagamento, 'forma_pagamento', { max: 60, required: false }),
  };
  const preview = [
    `Cobrança:   #${row.id} — ${row.description}`,
    `Cliente:    ${row.cliente || '(sem cliente)'}`,
    `Valor:      ${centsToBRL(row.amount_cents)}`,
    `Vencia em:  ${row.due_date}`,
    `Pago em:    ${payload.paid_date}`,
    `Forma:      ${payload.payment_method || '(não informada)'}`,
  ].join('\n');
  return registrar(env, session, {
    tool: 'cobranca.baixar',
    title: `Dar baixa na cobrança #${id} (${centsToBRL(row.amount_cents)})`,
    summary: `Marca a cobrança #${id} como paga em ${payload.paid_date}.`,
    payload, preview,
  });
}

async function crmProporBaixaCobranca(env, args, session) {
  const { linha, payload } = await prepararBaixa(env, args);
  const preview = [
    'Sistema:    CRM (crm.maninhocriativos.com.br)',
    `Cobrança:   ${linha.description}`,
    `Cliente:    ${linha.client_name || '(sem cliente)'}`,
    `Valor:      ${reais(linha.amount)}`,
    `Vencia em:  ${linha.due_date || '(sem vencimento)'}`,
    `Pago em:    ${payload.paid_at}`,
    `Forma:      ${payload.payment_method}`,
    'Aviso ao cliente: nenhum',
  ].join('\n');
  return registrar(env, session, {
    tool: 'crm.cobranca.baixar',
    title: `CRM: dar baixa na cobrança de ${linha.client_name || linha.description} (${reais(linha.amount)})`,
    summary: `Marca a cobrança do CRM como paga em ${payload.paid_at}. O cliente não recebe mensagem.`,
    payload, preview,
  });
}

async function proporDespesa(env, args, session) {
  const payload = {
    category: requireText(args.categoria, 'categoria', { max: 60 }),
    description: requireText(args.descricao, 'descricao', { max: 200 }),
    amount_cents: requireCents(args.valor_centavos, 'valor_centavos'),
    due_date: requireDate(args.vencimento, 'vencimento'),
    status: oneOf(args.situacao, ['pending', 'paid'], 'situacao', 'pending'),
    payment_method: requireText(args.forma_pagamento, 'forma_pagamento', { max: 60, required: false }),
    notes: requireText(args.observacoes, 'observacoes', { max: 1000, required: false }),
    counterparty_name: requireText(args.fornecedor, 'fornecedor', { max: 150 }),
    counterparty_document: requireText(args.fornecedor_documento, 'fornecedor_documento', { max: 32, required: false }),
    expense_scope: oneOf(args.escopo, ['business', 'household'], 'escopo', 'business'),
  };
  const escopo = payload.expense_scope === 'household' ? 'pessoal (household)' : 'empresa (business)';
  const preview = [
    `Tipo:        Saída (despesa)`,
    `Escopo:      ${escopo}`,
    `Fornecedor:  ${payload.counterparty_name}${payload.counterparty_document ? ` (${payload.counterparty_document})` : ''}`,
    `Descrição:   ${payload.description}`,
    `Categoria:   ${payload.category}`,
    `Valor:       ${centsToBRL(payload.amount_cents)}  (${payload.amount_cents} centavos)`,
    `Vencimento:  ${payload.due_date}`,
    `Situação:    ${payload.status === 'paid' ? 'já paga' : 'pendente'}`,
    payload.notes ? `Observações: ${payload.notes}` : '',
  ].filter(Boolean).join('\n');
  return registrar(env, session, {
    tool: 'despesa.criar',
    title: `Lançar despesa de ${centsToBRL(payload.amount_cents)} — ${escopo}`,
    summary: `Registra uma saída de ${centsToBRL(payload.amount_cents)} para ${payload.counterparty_name}, vencendo em ${payload.due_date}.`,
    payload, preview,
  });
}

const STATUS_PROJETO = ['briefing', 'creation', 'review', 'approved', 'delivered', 'paused', 'cancelled'];

async function proporProjeto(env, args, session) {
  const id = args.id ? Number(args.id) : 0;
  let atual = null;
  if (id) {
    atual = await env.DB.prepare(`SELECT * FROM design_projects WHERE id = ?`).bind(id).first();
    if (!atual) throw new McpError(`Projeto #${id} não existe`, 'nao_encontrado');
  }
  const clientId = args.cliente_id ? Number(args.cliente_id) : (atual?.client_id || 0);
  if (!clientId) throw new McpError('Informe cliente_id para criar o projeto', 'campo_ausente');
  const cliente = await clienteExiste(env, clientId);
  const progresso = args.progresso === undefined ? (atual?.progress ?? 0) : Number(args.progresso);
  if (!Number.isInteger(progresso) || progresso < 0 || progresso > 100) {
    throw new McpError('progresso deve ser um inteiro de 0 a 100', 'campo_invalido');
  }
  const payload = {
    id: id || null,
    client_id: clientId,
    title: requireText(args.titulo ?? atual?.title, 'titulo', { max: 150 }),
    service: requireText(args.servico ?? atual?.service, 'servico', { max: 100 }),
    status: oneOf(args.status ?? atual?.status, STATUS_PROJETO, 'status', 'briefing'),
    value_cents: args.valor_centavos === undefined
      ? (atual?.value_cents ?? 0)
      : requireCents(args.valor_centavos, 'valor_centavos'),
    deadline: requireDate(args.prazo ?? atual?.deadline, 'prazo', { required: false }),
    progress: progresso,
    notes: requireText(args.observacoes ?? atual?.notes, 'observacoes', { max: 1000, required: false }),
  };
  const preview = [
    `Cliente:   #${cliente.id} ${cliente.name}`,
    `Título:    ${payload.title}`,
    `Serviço:   ${payload.service}`,
    `Status:    ${payload.status}${atual && atual.status !== payload.status ? `  (era ${atual.status})` : ''}`,
    `Valor:     ${centsToBRL(payload.value_cents)}`,
    `Prazo:     ${payload.deadline || '(sem prazo)'}`,
    `Progresso: ${payload.progress}%${atual && atual.progress !== payload.progress ? `  (era ${atual.progress}%)` : ''}`,
    payload.notes ? `Observações: ${payload.notes}` : '',
  ].filter(Boolean).join('\n');
  return registrar(env, session, {
    tool: 'projeto.salvar',
    title: id ? `Atualizar projeto #${id} (${payload.title})` : `Criar projeto "${payload.title}"`,
    summary: id
      ? `Altera o projeto #${id} do cliente ${cliente.name}.`
      : `Cria um projeto para ${cliente.name}.`,
    payload, preview,
  });
}

async function proporPapelaria(env, args, session) {
  const id = args.id ? Number(args.id) : 0;
  if (id) {
    const existing = await env.DB.prepare(`SELECT id FROM stationery_products WHERE id = ?`).bind(id).first();
    if (!existing) throw new McpError(`Produto #${id} não existe`, 'nao_encontrado');
  }
  const materiais = Array.isArray(args.materiais) ? args.materiais : [];
  if (materiais.length > 50) throw new McpError('No máximo 50 materiais por produto', 'campo_invalido');
  const normalizados = materiais.map((material, indice) => {
    const quantidade = Number(material?.quantidade);
    if (!Number.isFinite(quantidade) || quantidade <= 0) {
      throw new McpError(`Material ${indice + 1}: quantidade inválida`, 'campo_invalido');
    }
    return {
      name: requireText(material?.nome, `material ${indice + 1} nome`, { max: 120 }),
      quantity: quantidade,
      unit_cost_cents: requireCents(material?.custo_unitario_centavos, `material ${indice + 1} custo_unitario_centavos`),
    };
  });
  const payload = {
    id: id || null,
    name: requireText(args.nome, 'nome', { max: 150 }),
    notes: requireText(args.observacoes, 'observacoes', { max: 1000, required: false }),
    other_cost_cents: args.outros_custos_centavos ? requireCents(args.outros_custos_centavos, 'outros_custos_centavos') : 0,
    sale_price_cents: requireCents(args.preco_venda_centavos, 'preco_venda_centavos'),
    materials: normalizados,
  };
  const custoMateriais = normalizados.reduce((sum, m) => sum + Math.round(m.quantity * m.unit_cost_cents), 0);
  const custoTotal = custoMateriais + payload.other_cost_cents;
  const lucro = payload.sale_price_cents - custoTotal;
  const margem = payload.sale_price_cents ? ((lucro / payload.sale_price_cents) * 100).toFixed(1) : '0.0';
  const preview = [
    `Produto:        ${payload.name}`,
    ...normalizados.map(m => `  - ${m.name}: ${m.quantity} x ${centsToBRL(m.unit_cost_cents)} = ${centsToBRL(Math.round(m.quantity * m.unit_cost_cents))}`),
    `Materiais:      ${centsToBRL(custoMateriais)}`,
    `Outros custos:  ${centsToBRL(payload.other_cost_cents)}`,
    `Custo total:    ${centsToBRL(custoTotal)}`,
    `Preço de venda: ${centsToBRL(payload.sale_price_cents)}`,
    `Lucro:          ${centsToBRL(lucro)}  (margem ${margem}%)`,
  ].join('\n');
  if (lucro < 0) {
    return registrar(env, session, {
      tool: 'papelaria.salvar',
      title: `${id ? 'Atualizar' : 'Cadastrar'} produto "${payload.name}" — ATENÇÃO: prejuízo`,
      summary: `O preço de venda (${centsToBRL(payload.sale_price_cents)}) está abaixo do custo total (${centsToBRL(custoTotal)}). Confira antes de aprovar.`,
      payload, preview,
    });
  }
  return registrar(env, session, {
    tool: 'papelaria.salvar',
    title: `${id ? `Atualizar produto #${id}` : 'Cadastrar produto'} "${payload.name}"`,
    summary: `Custo ${centsToBRL(custoTotal)}, venda ${centsToBRL(payload.sale_price_cents)}, lucro ${centsToBRL(lucro)} (margem ${margem}%).`,
    payload, preview,
  });
}

const CAMINHO_PROIBIDO = /(^|\/)(\.github\/workflows|\.env|wrangler\.toml|wrangler\.[a-z]+\.jsonc)(\/|$)/i;

async function proporAlteracaoCodigo(env, args, session) {
  const arquivos = Array.isArray(args.arquivos) ? args.arquivos : [];
  if (!arquivos.length) throw new McpError('Informe ao menos um arquivo', 'campo_ausente');
  if (arquivos.length > 20) throw new McpError('No máximo 20 arquivos por proposta', 'campo_invalido');
  const normalizados = arquivos.map((arquivo, indice) => {
    const caminho = requireText(arquivo?.caminho, `arquivo ${indice + 1} caminho`, { max: 300 });
    if (caminho.startsWith('/') || caminho.includes('..')) {
      throw new McpError(`Caminho inválido: ${caminho}`, 'campo_invalido');
    }
    if (CAMINHO_PROIBIDO.test(caminho)) {
      throw new McpError(`Não altero este arquivo pelo assistente: ${caminho}. Peça ao dono para editar à mão.`, 'caminho_bloqueado');
    }
    const apagar = arquivo?.apagar === true;
    const conteudo = apagar ? '' : String(arquivo?.conteudo ?? '');
    if (!apagar && !conteudo) throw new McpError(`Arquivo ${caminho} veio sem conteúdo`, 'campo_ausente');
    if (conteudo.length > 200_000) throw new McpError(`Arquivo ${caminho} grande demais`, 'campo_invalido');
    return { path: caminho, content: conteudo, delete: apagar };
  });
  const payload = {
    message: requireText(args.mensagem, 'mensagem', { max: 300 }),
    branch: requireText(args.branch, 'branch', { max: 80, required: false }) || 'main',
    files: normalizados,
  };
  const resumoArquivos = normalizados
    .map(f => `${f.delete ? 'apagar  ' : 'gravar  '} ${f.path}${f.delete ? '' : ` (${f.content.length} caracteres)`}`)
    .join('\n');
  const preview = `Commit: ${payload.message}
Branch: ${payload.branch}

${resumoArquivos}

--- conteúdo proposto ---

${normalizados.filter(f => !f.delete).map(f => `===== ${f.path} =====\n${f.content.slice(0, 2000)}${f.content.length > 2000 ? '\n... (restante omitido na prévia)' : ''}`).join('\n\n')}`;
  return registrar(env, session, {
    tool: 'codigo.commit',
    title: `Publicar alteração de código: ${payload.message}`,
    summary: `Cria um commit em ${payload.branch} mexendo em ${normalizados.length} arquivo(s). Ao aprovar, o CI aplica migrations no banco de produção e publica o site.`,
    payload, preview,
  });
}

async function proporDeploy(env, args, session) {
  const projeto = requireText(args.projeto, 'projeto', { max: 80, required: false }) || 'maninho-criativos-links';
  const payload = { project: projeto };
  return registrar(env, session, {
    tool: 'deploy.publicar',
    title: `Publicar novo deploy do projeto ${projeto}`,
    summary: `Dispara um deploy do projeto ${projeto} na Cloudflare Pages a partir do último commit do branch de produção.`,
    payload,
    preview: `Projeto Cloudflare Pages: ${projeto}\nOrigem: último commit do branch de produção`,
  });
}

export const WRITE_TOOLS = [
  {
    name: 'propor_cliente',
    title: 'Propor cadastro/alteração de cliente',
    description: '[Site de links] Monta a proposta de criar ou atualizar um cliente. NÃO grava nada: a alteração só acontece depois que o dono aprovar na tela de aprovações. Informe id para atualizar um cliente existente.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Id do cliente, só para atualizar' },
        nome: { type: 'string' },
        email: { type: 'string' },
        telefone: { type: 'string' },
        documento: { type: 'string', description: 'CPF ou CNPJ' },
        endereco: { type: 'string' },
        cidade: { type: 'string' },
        estado: { type: 'string', description: 'Sigla de 2 letras' },
        cep: { type: 'string' },
        observacoes: { type: 'string' },
        ativo: { type: 'boolean' },
      },
      required: ['nome'],
    },
    handler: proporCliente,
  },
  {
    name: 'propor_cobranca',
    title: 'Propor cobrança',
    description: '[Site de links] Monta a proposta de uma nova cobrança (entrada pendente). NÃO grava nada até o dono aprovar. Valores sempre em centavos inteiros.',
    inputSchema: {
      type: 'object',
      properties: {
        cliente_id: { type: 'integer' },
        projeto_id: { type: 'integer' },
        categoria: { type: 'string' },
        descricao: { type: 'string' },
        valor_centavos: { type: 'integer', description: 'Valor em centavos, ex.: 25000 para R$ 250,00' },
        vencimento: { type: 'string', description: 'AAAA-MM-DD' },
        forma_pagamento: { type: 'string' },
        observacoes: { type: 'string' },
      },
      required: ['categoria', 'descricao', 'valor_centavos', 'vencimento'],
    },
    handler: proporCobranca,
  },
  {
    name: 'propor_baixa_cobranca',
    title: 'Propor baixa de cobrança',
    description: '[Site de links] Monta a proposta de marcar uma cobrança como paga. NÃO grava nada até o dono aprovar.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Id da cobrança' },
        data_pagamento: { type: 'string', description: 'AAAA-MM-DD' },
        forma_pagamento: { type: 'string' },
      },
      required: ['id', 'data_pagamento'],
    },
    handler: proporBaixaCobranca,
  },
  {
    name: 'propor_despesa',
    title: 'Propor despesa',
    description: '[Site de links] Monta a proposta de uma despesa. Fornecedor é obrigatório. Use escopo household para despesa pessoal. NÃO grava nada até o dono aprovar.',
    inputSchema: {
      type: 'object',
      properties: {
        categoria: { type: 'string' },
        descricao: { type: 'string' },
        valor_centavos: { type: 'integer' },
        vencimento: { type: 'string', description: 'AAAA-MM-DD' },
        situacao: { type: 'string', enum: ['pending', 'paid'] },
        fornecedor: { type: 'string', description: 'Nome do fornecedor ou beneficiário' },
        fornecedor_documento: { type: 'string' },
        escopo: { type: 'string', enum: ['business', 'household'] },
        forma_pagamento: { type: 'string' },
        observacoes: { type: 'string' },
      },
      required: ['categoria', 'descricao', 'valor_centavos', 'vencimento', 'fornecedor'],
    },
    handler: proporDespesa,
  },
  {
    name: 'propor_projeto',
    title: 'Propor projeto',
    description: '[Site de links] Monta a proposta de criar ou atualizar um projeto de design (inclusive mudar status ou progresso). NÃO grava nada até o dono aprovar.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Id do projeto, só para atualizar' },
        cliente_id: { type: 'integer' },
        titulo: { type: 'string' },
        servico: { type: 'string' },
        status: { type: 'string', enum: STATUS_PROJETO },
        valor_centavos: { type: 'integer' },
        prazo: { type: 'string', description: 'AAAA-MM-DD' },
        progresso: { type: 'integer', description: '0 a 100' },
        observacoes: { type: 'string' },
      },
    },
    handler: proporProjeto,
  },
  {
    name: 'propor_produto_papelaria',
    title: 'Propor produto de papelaria',
    description: '[Site de links] Monta a proposta de cadastrar ou atualizar um produto de papelaria com seus materiais. Calcula custo, lucro e margem na prévia. NÃO grava nada até o dono aprovar.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Id do produto, só para atualizar' },
        nome: { type: 'string' },
        observacoes: { type: 'string' },
        outros_custos_centavos: { type: 'integer' },
        preco_venda_centavos: { type: 'integer' },
        materiais: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              nome: { type: 'string' },
              quantidade: { type: 'number' },
              custo_unitario_centavos: { type: 'integer' },
            },
            required: ['nome', 'quantidade', 'custo_unitario_centavos'],
          },
        },
      },
      required: ['nome', 'preco_venda_centavos'],
    },
    handler: proporPapelaria,
  },
  {
    name: 'propor_alteracao_codigo',
    title: 'Propor alteração de código',
    description: 'Monta a proposta de um commit no repositório do sistema. Envie o conteúdo COMPLETO de cada arquivo. Leia o arquivo antes com ler_arquivo_codigo. NÃO publica nada até o dono aprovar; a aprovação dispara o CI, que aplica migrations em produção e publica o site.',
    inputSchema: {
      type: 'object',
      properties: {
        mensagem: { type: 'string', description: 'Mensagem do commit, em pt-BR' },
        branch: { type: 'string', description: 'Padrão: main' },
        arquivos: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              caminho: { type: 'string', description: 'Caminho relativo à raiz do repositório' },
              conteudo: { type: 'string', description: 'Conteúdo completo do arquivo' },
              apagar: { type: 'boolean', description: 'true para remover o arquivo' },
            },
            required: ['caminho'],
          },
        },
      },
      required: ['mensagem', 'arquivos'],
    },
    handler: proporAlteracaoCodigo,
  },
  {
    name: 'propor_deploy',
    title: 'Propor publicação',
    description: 'Monta a proposta de disparar um deploy na Cloudflare Pages. NÃO publica nada até o dono aprovar.',
    inputSchema: {
      type: 'object',
      properties: { projeto: { type: 'string', description: 'Padrão: maninho-criativos-links' } },
    },
    handler: proporDeploy,
  },
  {
    name: 'crm_propor_baixa_cobranca',
    title: 'CRM: propor baixa de cobrança',
    description: '[CRM] Monta a proposta de marcar como paga uma cobrança do CRM. NÃO grava nada até o dono aprovar, e não envia mensagem ao cliente. Pegue o id em crm_listar_cobrancas.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Id da cobrança no CRM (texto longo, não número)' },
        data_pagamento: { type: 'string', description: 'AAAA-MM-DD, até hoje' },
        forma_pagamento: { type: 'string', enum: FORMAS_PAGAMENTO },
      },
      required: ['id', 'data_pagamento', 'forma_pagamento'],
    },
    handler: crmProporBaixaCobranca,
  },
];
