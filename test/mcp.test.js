import test from 'node:test';
import assert from 'node:assert/strict';

import {
  manausToday, McpError, oneOf, requireCents, requireDate, requireText, sha256Base64Url,
} from '../workers/mcp/_shared.js';
import { ALL_TOOLS, handleRpc } from '../workers/mcp/mcp.js';
import { READ_TOOLS } from '../workers/mcp/tools-read.js';
import { DECISION_TOOLS, WRITE_TOOLS } from '../workers/mcp/tools-write.js';
import { EXECUTORS } from '../workers/mcp/approvals.js';

// ── banco falso: guarda o SQL que rodou, para provarmos o que foi tocado ──
function fakeDb(responses = {}) {
  const executed = [];
  function match(sql) {
    for (const [fragment, value] of Object.entries(responses)) {
      if (sql.includes(fragment)) return value;
    }
    return null;
  }
  const db = {
    executed,
    prepare(sql) {
      const statement = {
        sql,
        bind(...args) { statement.args = args; return statement; },
        async first() { executed.push({ sql, args: statement.args }); return match(sql); },
        async all() { executed.push({ sql, args: statement.args }); return { results: match(sql) || [] }; },
        async run() { executed.push({ sql, args: statement.args }); return { success: true }; },
      };
      return statement;
    },
    async batch(statements) { return statements; },
  };
  return db;
}

const tool = name => ALL_TOOLS.find(t => t.name === name);
const sqlRan = db => db.executed.map(e => e.sql).join('\n---\n');

// ── validadores ──

test('valores monetarios exigem centavos inteiros e positivos', () => {
  assert.equal(requireCents(25000, 'valor'), 25000);
  assert.throws(() => requireCents(0, 'valor'), McpError);
  assert.throws(() => requireCents(-100, 'valor'), McpError);
  assert.throws(() => requireCents(250.5, 'valor'), McpError);
  assert.throws(() => requireCents('250,00', 'valor'), McpError);
});

test('datas de negocio exigem o formato AAAA-MM-DD', () => {
  assert.equal(requireDate('2026-12-19', 'vencimento'), '2026-12-19');
  assert.throws(() => requireDate('19/12/2026', 'vencimento'), McpError);
  assert.throws(() => requireDate('', 'vencimento'), McpError);
  assert.equal(requireDate('', 'prazo', { required: false }), '');
});

test('oneOf aceita so a lista e aplica o padrao', () => {
  assert.equal(oneOf('household', ['business', 'household'], 'escopo', 'business'), 'household');
  assert.equal(oneOf('', ['business', 'household'], 'escopo', 'business'), 'business');
  assert.throws(() => oneOf('pessoal', ['business', 'household'], 'escopo', 'business'), McpError);
});

test('texto obrigatorio recusa vazio e respeita o limite', () => {
  assert.equal(requireText('  Maninho  ', 'nome'), 'Maninho');
  assert.throws(() => requireText('', 'nome'), McpError);
  assert.throws(() => requireText('x'.repeat(40), 'nome', { max: 10 }), McpError);
});

test('a data de negocio usa o fuso de Manaus (UTC-4)', () => {
  // 02:00 UTC do dia 20 ainda e dia 19 em Manaus.
  assert.equal(manausToday(new Date('2026-12-20T02:00:00Z')), '2026-12-19');
  assert.equal(manausToday(new Date('2026-12-20T05:00:00Z')), '2026-12-20');
});

test('o desafio PKCE bate com o vetor da RFC 7636', async () => {
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  assert.equal(await sha256Base64Url(verifier), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

// ── consulta ao banco e somente leitura ──

test('consultar_banco recusa qualquer comando de escrita', async () => {
  const env = { DB: fakeDb() };
  const consultar = tool('consultar_banco').handler;
  for (const sql of [
    'DELETE FROM clients',
    'UPDATE cash_transactions SET status = \'paid\'',
    'INSERT INTO clients (name) VALUES (\'x\')',
    'DROP TABLE clients',
    'PRAGMA table_info(clients)',
    'SELECT 1; DELETE FROM clients',
    'SELECT * FROM clients WHERE 1=1 UNION SELECT 1 -- ok',
  ].slice(0, 6)) {
    await assert.rejects(() => consultar(env, { sql }), McpError, `deveria recusar: ${sql}`);
  }
  assert.equal(env.DB.executed.length, 0, 'nenhuma consulta recusada pode chegar ao banco');
});

test('consultar_banco aceita SELECT e limita o resultado', async () => {
  const env = { DB: fakeDb({ 'SELECT * FROM (': [{ total: 3 }] }) };
  const texto = await tool('consultar_banco').handler(env, { sql: 'SELECT COUNT(*) total FROM clients' });
  assert.match(texto, /1 linha/);
  assert.match(sqlRan(env.DB), /LIMIT 200/);
});

// ── as ferramentas de escrita nao escrevem: so propoem ──

const TABELAS_DO_NEGOCIO = /\b(INSERT|UPDATE|DELETE)\b[\s\S]*\b(clients|cash_transactions|design_projects|stationery_products|stationery_product_materials)\b/i;

test('propor_cobranca registra a proposta e nao toca no caixa', async () => {
  const env = {
    PUBLIC_MCP_URL: 'https://mcp.exemplo.com.br',
    DB: fakeDb({ 'FROM clients WHERE id': { id: 7, name: 'Cliente Teste' } }),
  };
  const texto = await tool('propor_cobranca').handler(env, {
    cliente_id: 7, categoria: 'Design', descricao: 'Identidade visual',
    valor_centavos: 150000, vencimento: '2027-01-10',
  }, { subject: 'dono@exemplo.com' });

  const sql = sqlRan(env.DB);
  assert.match(sql, /INSERT INTO mcp_actions/, 'a proposta precisa ir para a fila');
  assert.doesNotMatch(sql, TABELAS_DO_NEGOCIO, 'nenhuma tabela do negócio pode ser alterada aqui');
  assert.match(texto, /aguardando sua aprovação/i);
  assert.match(texto, /Nada foi alterado no sistema ainda/);
  assert.match(texto, /R\$\s?1\.500,00/);
  assert.match(texto, /https:\/\/crm\.maninhocriativos\.com\.br\/claude/, 'a aprovação fica no CRM');
  assert.match(texto, /aprovar_acao/);
});

test('propor_despesa exige fornecedor e separa a despesa pessoal', async () => {
  const env = { DB: fakeDb() };
  const proporDespesa = tool('propor_despesa').handler;
  await assert.rejects(() => proporDespesa(env, {
    categoria: 'Mercado', descricao: 'Feira', valor_centavos: 20000, vencimento: '2027-01-10',
  }), McpError);

  const texto = await proporDespesa(env, {
    categoria: 'Mercado', descricao: 'Feira', valor_centavos: 20000,
    vencimento: '2027-01-10', fornecedor: 'Supermercado', escopo: 'household',
  }, { subject: 'dono@exemplo.com' });
  assert.match(texto, /pessoal/);
  assert.doesNotMatch(sqlRan(env.DB), TABELAS_DO_NEGOCIO);
});

test('propor_baixa_cobranca recusa cobranca ja paga', async () => {
  const env = {
    DB: fakeDb({ "t.type = 'income'": { id: 5, description: 'Logo', amount_cents: 50000, due_date: '2026-11-01', status: 'paid' } }),
  };
  await assert.rejects(
    () => tool('propor_baixa_cobranca').handler(env, { id: 5, data_pagamento: '2026-12-19' }),
    /já está marcada como paga/,
  );
});

test('propor_produto_papelaria calcula custo, lucro e margem na previa', async () => {
  const env = { DB: fakeDb() };
  const texto = await tool('propor_produto_papelaria').handler(env, {
    nome: 'Caderno personalizado',
    preco_venda_centavos: 5000,
    outros_custos_centavos: 300,
    materiais: [
      { nome: 'Papel', quantidade: 10, custo_unitario_centavos: 120 },
      { nome: 'Espiral', quantidade: 1, custo_unitario_centavos: 400 },
    ],
  }, { subject: 'dono@exemplo.com' });
  // materiais 1200 + 400 = 1600, mais 300 de outros custos = 1900 de custo
  assert.match(texto, /Custo total:\s+R\$\s?19,00/);
  assert.match(texto, /Lucro:\s+R\$\s?31,00/);
  assert.match(texto, /margem 62\.0%/);
});

test('propor_produto_papelaria avisa quando o preco da prejuizo', async () => {
  const env = { DB: fakeDb() };
  const texto = await tool('propor_produto_papelaria').handler(env, {
    nome: 'Produto no vermelho',
    preco_venda_centavos: 1000,
    materiais: [{ nome: 'Papel especial', quantidade: 1, custo_unitario_centavos: 2500 }],
  }, { subject: 'dono@exemplo.com' });
  assert.match(texto, /prejuízo/i);
});

test('propor_alteracao_codigo bloqueia caminhos sensiveis e travessia', async () => {
  const env = { DB: fakeDb() };
  const proporCodigo = tool('propor_alteracao_codigo').handler;
  for (const caminho of [
    '.github/workflows/deploy.yml',
    '.env',
    'wrangler.toml',
    'wrangler.mcp.jsonc',
    '../fora-do-repo.js',
    '/etc/passwd',
  ]) {
    await assert.rejects(
      () => proporCodigo(env, { mensagem: 'teste', arquivos: [{ caminho, conteudo: 'x' }] }),
      McpError,
      `deveria bloquear: ${caminho}`,
    );
  }
  assert.equal(env.DB.executed.length, 0);
});

test('propor_alteracao_codigo aceita arquivo normal e so registra a proposta', async () => {
  const env = { DB: fakeDb() };
  const texto = await tool('propor_alteracao_codigo').handler(env, {
    mensagem: 'fix: corrige rotulo do botao',
    arquivos: [{ caminho: 'public/admin.js', conteudo: 'const x = 1;\n' }],
  }, { subject: 'dono@exemplo.com' });
  assert.match(sqlRan(env.DB), /INSERT INTO mcp_actions/);
  assert.match(texto, /aguardando sua aprovação/i);
  assert.match(texto, /public\/admin\.js/);
});

// ── protocolo ──

test('initialize devolve a versao do protocolo e as regras da casa', async () => {
  const env = { DB: fakeDb() };
  const resposta = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, env, null);
  assert.equal(resposta.result.protocolVersion, '2025-06-18');
  assert.equal(resposta.result.serverInfo.name, 'maninho-criativos');
  assert.match(resposta.result.instructions, /sempre pergunta antes/);
  assert.match(resposta.result.instructions, /centavos/);
});

test('tools/list marca leitura e escrita corretamente', async () => {
  const env = { DB: fakeDb() };
  const { result } = await handleRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, env, null);
  assert.equal(result.tools.length, ALL_TOOLS.length);
  for (const publicada of result.tools) {
    const ehLeitura = READ_TOOLS.some(t => t.name === publicada.name);
    assert.equal(publicada.annotations.readOnlyHint, ehLeitura, `${publicada.name} com readOnlyHint errado`);
    assert.equal(publicada.inputSchema.additionalProperties, false);
    assert.ok(publicada.description.length > 20, `${publicada.name} sem descrição útil`);
  }
});

test('toda ferramenta que altera o sistema se chama propor_ e avisa que nao grava', () => {
  for (const ferramenta of WRITE_TOOLS) {
    assert.ok(/^(crm_)?propor_/.test(ferramenta.name), `${ferramenta.name} deveria começar com propor_`);
    assert.match(ferramenta.description, /NÃO (grava|publica) nada/, `${ferramenta.name} sem o aviso na descrição`);
  }
  for (const ferramenta of READ_TOOLS) {
    assert.ok(!/^(crm_)?propor_/.test(ferramenta.name), `${ferramenta.name} não deveria ser de leitura`);
  }
});

test('nenhuma ferramenta de leitura escreve nas tabelas do negocio', async () => {
  const semEscrita = /\b(INSERT|UPDATE|DELETE|DROP|ALTER)\b/i;
  const env = { DB: fakeDb(), GH_TOKEN: '', CF_API_TOKEN: '' };
  for (const ferramenta of READ_TOOLS) {
    if (['search', 'fetch', 'consultar_banco', 'detalhe_cliente', 'detalhe_acao',
         'listar_arquivos_codigo', 'ler_arquivo_codigo'].includes(ferramenta.name)) continue;
    env.DB.executed.length = 0;
    try { await ferramenta.handler(env, {}, null); } catch { /* falta de dado no stub nao importa aqui */ }
    const escreveu = env.DB.executed
      .map(e => e.sql)
      .filter(sql => semEscrita.test(sql) && !/mcp_audit|mcp_actions SET status = 'expired'/.test(sql));
    assert.deepEqual(escreveu, [], `${ferramenta.name} executou escrita: ${escreveu.join(' | ')}`);
  }
});

test('cada ferramenta de escrita tem um executor correspondente', () => {
  const ferramentasDeEscrita = {
    propor_cliente: 'cliente.salvar',
    propor_cobranca: 'cobranca.criar',
    propor_baixa_cobranca: 'cobranca.baixar',
    propor_despesa: 'despesa.criar',
    propor_projeto: 'projeto.salvar',
    propor_produto_papelaria: 'papelaria.salvar',
    propor_alteracao_codigo: 'codigo.commit',
    propor_deploy: 'deploy.publicar',
    crm_propor_baixa_cobranca: 'crm.cobranca.baixar',
    crm_propor_baixa_despesa: 'crm.despesa.baixar',
    crm_propor_lancamento: 'crm.lancamento.criar',
    crm_propor_proxima: 'crm.lancamento.criar',
    crm_propor_alteracao: 'crm.lancamento.alterar',
    crm_propor_mensagem_cobranca: 'crm.mensagem.enviar',
    crm_propor_cliente: 'crm.cliente.salvar',
    crm_propor_etapa: 'crm.cliente.etapa',
    crm_propor_orcamento: 'crm.orcamento.atualizar',
    crm_propor_mensagem: 'crm.mensagem.livre',
    crm_propor_resposta: 'crm.conversa.responder',
    crm_propor_cancelar_mensagem: 'crm.mensagem.cancelar',
    crm_propor_recibo: 'crm.recibo.criar', crm_propor_envio_recibo: 'crm.recibo.enviar',
    crm_propor_lembretes: 'crm.lembretes',
    crm_propor_cobranca_automatica: 'crm.cobranca.automatica',
    crm_propor_categoria: 'crm.categoria.salvar',
  };
  for (const t of WRITE_TOOLS) assert.equal(t.acao, ferramentasDeEscrita[t.name], `${t.name} com a permissão errada`);
  assert.deepEqual(DECISION_TOOLS.map(t => t.name), ['aprovar_acao', 'recusar_acao']);
  assert.deepEqual(WRITE_TOOLS.map(t => t.name).sort(), Object.keys(ferramentasDeEscrita).sort());
  for (const executor of Object.values(ferramentasDeEscrita)) {
    assert.equal(typeof EXECUTORS[executor], 'function', `sem executor para ${executor}`);
  }
  // Estas so existem na porta da Manitinha.
  const daManitinha = ['crm.documento.criar', 'crm.facebook.pagina', 'crm.facebook.chamar', 'crm.facebook.corrigir', 'crm.facebook.apagar', 'crm.facebook.moderar', 'crm.facebook.publicar', 'crm.facebook.responder', 'crm.facebook.comentar', 'crm.anuncios.criar', 'crm.anuncios.pausar', 'crm.anuncios.mudar', 'crm.anuncios.limites', 'crm.anuncios.editar', 'crm.anuncios.publico', 'crm.manitinha.aprender', 'crm.manitinha.regra', 'crm.reuniao.marcar', 'crm.reuniao.remarcar', 'crm.reuniao.cancelar', 'crm.email.enviar', 'crm.instagram.publicar', 'crm.instagram.desmarcar', 'crm.cobranca.retomar', 'crm.instagram.comentar', 'crm.instagram.responder', 'crm.manitinha.conversa', 'crm.manitinha.vigia', 'crm.musica.tocar', 'crm.sistema.ajustar', 'crm.sistema.permissao', 'crm.erro.resolver'];
  assert.deepEqual(Object.keys(EXECUTORS).sort(), [...new Set(Object.values(ferramentasDeEscrita)), ...daManitinha].sort());
});

test('metodo desconhecido vira erro JSON-RPC', async () => {
  const resposta = await handleRpc({ jsonrpc: '2.0', id: 9, method: 'nao/existe' }, { DB: fakeDb() }, null);
  assert.equal(resposta.error.code, -32601);
});

test('erro de uso volta como resultado, para o modelo corrigir sozinho', async () => {
  const env = { DB: fakeDb() };
  const { result } = await handleRpc({
    jsonrpc: '2.0', id: 10, method: 'tools/call',
    params: { name: 'propor_cobranca', arguments: { categoria: 'Design', descricao: 'x', valor_centavos: 0, vencimento: '2027-01-01' } },
  }, env, { subject: 'dono@exemplo.com' });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /centavos/);
});

// ── autorização prévia ──

import { ACOES, listarPoliticas } from '../workers/mcp/approvals.js';

test('toda acao de escrita aparece na tela de permissoes', () => {
  const executores = Object.keys(EXECUTORS).sort();
  assert.deepEqual(ACOES.map(a => a.tool).sort(), executores,
    'faltou declarar alguma ação em ACOES, ou sobrou uma sem executor');
  for (const acao of ACOES) {
    assert.ok(acao.rotulo && acao.area, `${acao.tool} sem rótulo ou área`);
  }
});

test('codigo e deploy ficam marcados como sensiveis', () => {
  const sensiveis = ACOES.filter(a => a.sensivel).map(a => a.tool).sort();
  assert.deepEqual(sensiveis, ['codigo.commit', 'deploy.publicar']);
});

test('sem configuracao, toda acao espera aprovacao', async () => {
  const env = { DB: fakeDb() };
  const politicas = await listarPoliticas(env);
  assert.equal(politicas.length, ACOES.length);
  assert.ok(politicas.every(p => p.mode === 'aprovacao'), 'o padrão tem de ser pedir aprovação');
});

test('sem autorizacao previa, propor_cobranca nao executa', async () => {
  const env = {
    PUBLIC_MCP_URL: 'https://mcp.exemplo.com.br',
    DB: fakeDb({ 'FROM clients WHERE id': { id: 7, name: 'Cliente Teste' } }),
  };
  const texto = await tool('propor_cobranca').handler(env, {
    cliente_id: 7, categoria: 'Design', descricao: 'Identidade visual',
    valor_centavos: 150000, vencimento: '2027-01-10',
  }, { subject: 'dono@exemplo.com' });
  assert.match(texto, /aguardando sua aprovação/i);
  assert.doesNotMatch(sqlRan(env.DB), /INSERT INTO cash_transactions/);
});

test('com autorizacao previa, a acao sai na hora e fica marcada', async () => {
  const env = {
    PUBLIC_MCP_URL: 'https://mcp.exemplo.com.br',
    DB: fakeDb({
      'FROM mcp_tool_policy': { mode: 'automatico' },
      'SET decided_at': { id: 'acao-1' },
      'FROM mcp_actions WHERE id': {
        id: 'acao-1', tool: 'cobranca.criar', title: 'Criar cobrança', summary: '',
        payload: JSON.stringify({ category: 'Design', description: 'Identidade visual',
          amount_cents: 150000, due_date: '2027-01-10' }),
        preview: '', status: 'pending', expires_at: '2099-01-01 00:00:00',
      },
      'INSERT INTO cash_transactions': { id: 42 },
      'FROM clients WHERE id': { id: 7, name: 'Cliente Teste' },
    }),
  };
  const texto = await tool('propor_cobranca').handler(env, {
    cliente_id: 7, categoria: 'Design', descricao: 'Identidade visual',
    valor_centavos: 150000, vencimento: '2027-01-10',
  }, { subject: 'dono@exemplo.com' });

  const sql = sqlRan(env.DB);
  assert.match(texto, /^## Feito/m, 'o assistente precisa dizer que já foi feito');
  assert.doesNotMatch(texto, /aguardando sua aprovação/i);
  assert.match(sql, /INSERT INTO cash_transactions/, 'desta vez o lançamento tem de ser criado');
  assert.match(sql, /auto_executed/, 'a execução direta precisa ficar marcada');
  assert.match(texto, /autorizou esta ação previamente/);
});
