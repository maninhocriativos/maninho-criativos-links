// Permissões do assistente e as ações de WhatsApp. SQLite em memória, dados fictícios.
import test from 'node:test';
import assert from 'node:assert/strict';

import { ALL_TOOLS, handleRpc } from '../workers/mcp/mcp.js';
import { definirPermissao, listarPermissoes, permissaoDaFerramenta, TODAS_LEITURAS } from '../workers/mcp/permissoes.js';
import { ambiente, ultima, usar } from './helpers-mcp-crm.js';

const C1 = '00000000-0000-4000-8000-0000000000c1';
const R2 = '00000000-0000-4000-8000-0000000000e2';
const dono = { subject: 'dono@exemplo.com' };
const mudar = (env, tool, mode) => definirPermissao(env, tool, mode, 'dono@exemplo.com');
const chamar = async (env, name, args = {}) => (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, env, dono)).result;
const lista = async env => (await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, env, dono)).result.tools.map(t => t.name);
const sim = env => usar(env, 'aprovar_acao', { ids: [ultima(env).id], fala_do_proprietario: 'sim' });
const mensagens = env => env.CRM_DB.banco.prepare('SELECT * FROM whatsapp_schedule').all().map(l => ({ ...l }));
const propostas = env => env.DB.banco.prepare('SELECT count(*) AS n FROM mcp_actions').get().n;

test('toda ferramenta tem uma permissão, menos as da própria aprovação', () => {
  const sem = ALL_TOOLS.filter(t => !permissaoDaFerramenta(t)).map(t => t.name).sort();
  assert.deepEqual(sem, ['aprovar_acao', 'detalhe_acao', 'listar_acoes', 'recusar_acao']);
  const nomes = new Set(ALL_TOOLS.map(t => t.name));
  for (const l of TODAS_LEITURAS) for (const f of l.ferramentas) assert.ok(nomes.has(f), `${f} não existe`);
});

test('desligar uma consulta some com ela da lista, recusa a chamada e fecha a pesquisa livre', async () => {
  const env = ambiente();
  await mudar(env, 'ler.crm.clientes', 'desligado');
  assert.ok(!(await lista(env)).includes('crm_listar_clientes'));
  assert.equal((await chamar(env, 'crm_listar_clientes')).isError, true);
  const sql = await chamar(env, 'crm_consultar_banco', { sql: 'SELECT name FROM clients' });
  assert.match(sql.content[0].text, /desligou/);
  assert.ok(!(await chamar(env, 'crm_listar_cobrancas')).isError, 'as outras seguem funcionando');
  await mudar(env, 'ler.crm.clientes', 'automatico');
  assert.ok(!(await chamar(env, 'crm_listar_clientes')).isError);
});

test('desligar uma ação impede propor e impede aprovar na conversa o que já estava na fila', async () => {
  const env = ambiente();
  await usar(env, 'crm_propor_mensagem', { cliente_id: C1, mensagem: 'Oi, {nome}' });
  await mudar(env, 'crm.mensagem.livre', 'desligado');
  assert.match(await sim(env), /desligou/);
  assert.equal(mensagens(env).length, 0);
  const antes = propostas(env);
  assert.equal((await chamar(env, 'crm_propor_mensagem', { cliente_id: C1, mensagem: 'Oi' })).isError, true);
  assert.equal(propostas(env), antes);
  assert.equal((await listarPermissoes(env)).find(p => p.tool === 'crm.mensagem.livre').mode, 'desligado');
});

test('cobrança em "direto" não manda WhatsApp se o envio pede aprovação ou está desligado', async () => {
  const env = ambiente();
  const args = { tipo: 'cobranca', descricao: 'Logo', valor: 100, vencimento: '2999-01-10', cliente_id: C1, enviar_em: 'agora' };
  await mudar(env, 'crm.lancamento.criar', 'automatico');
  assert.match(await usar(env, 'crm_propor_lancamento', args), /Posso executar/);
  assert.equal(mensagens(env).length, 0);
  await mudar(env, 'crm.mensagem.enviar', 'desligado');
  await assert.rejects(usar(env, 'crm_propor_lancamento', args), /Enviar cobrança ao cliente/);
  assert.match(await usar(env, 'crm_propor_lancamento', { ...args, enviar_em: undefined }), /## Feito/, 'sem mensagem, sai direto');
  await mudar(env, 'crm.mensagem.enviar', 'automatico');
  await usar(env, 'crm_propor_lancamento', { ...args, valor: 101 });
  assert.equal(mensagens(env).length, 1);
});

test('sem a migração 0030 tudo segue ligado, e modo inválido é recusado', async () => {
  const env = ambiente();
  await assert.rejects(mudar(env, 'ler.crm.clientes', 'aprovacao'), /Modo/);
  await assert.rejects(mudar(env, 'nada', 'desligado'), /desconhecida/);
  env.DB.banco.exec('DROP TABLE mcp_tool_blocked');
  assert.equal((await lista(env)).length, ALL_TOOLS.length);
});

test('a pesquisa livre do site não alcança contas nem tokens', async () => {
  const env = ambiente();
  for (const t of ['admin_users', '"mcp_oauth_tokens"', 'hub_secrets', 'sqlite_master']) {
    await assert.rejects(usar(env, 'consultar_banco', { sql: `SELECT * FROM ${t}` }), /senhas|tokens/);
  }
  assert.match(await usar(env, 'consultar_banco', { sql: 'SELECT name FROM leads' }), /Pessoa Teste/);
  await mudar(env, 'ler.crm.orcamentos', 'desligado');
  await assert.rejects(usar(env, 'consultar_banco', { sql: 'SELECT name FROM leads' }), /desligou/);
});

test('mensagem livre: só sai depois do sim, e dá para cancelar a programada', async () => {
  const env = ambiente();
  await assert.rejects(usar(env, 'crm_propor_mensagem', { cliente_id: C1, mensagem: 'Pague em {link}' }), /cobranca/);
  await usar(env, 'crm_propor_mensagem', { cliente_id: C1, mensagem: 'Olá, {nome}', enviar_em: '2027-01-05 09:00' });
  assert.equal(mensagens(env).length, 0);
  await sim(env);
  const [m] = mensagens(env);
  assert.deepEqual([m.message, m.status, m.transaction_id], ['Olá, Cliente | Um', 'agendado', null]);
  await usar(env, 'crm_propor_cancelar_mensagem', { id: m.id });
  await sim(env);
  assert.equal(mensagens(env)[0].status, 'cancelado');
  await assert.rejects(usar(env, 'crm_propor_cancelar_mensagem', { id: m.id }), /cancelado/);
});

test('recibo: só com arquivo guardado, e um envio novo troca o anterior', async () => {
  const env = ambiente();
  const novo = temArquivo => env.CRM_DB.banco.prepare(
    `INSERT OR REPLACE INTO receipts (id, number, client_name, service_description, amount, payment_method, issued_at, client_id, has_file) VALUES (?, 'REC-2', 'Cliente Um', 'Arte', 80, 'pix', '2026-05-01', ?, ?)`
  ).run(R2, C1, temArquivo);
  novo(0);
  await assert.rejects(usar(env, 'crm_propor_envio_recibo', { id: R2 }), /tela Recibos/);
  env.CRM_DB.banco.exec(`DELETE FROM receipts WHERE id = '${R2}'`);
  novo(1);
  for (let i = 0; i < 2; i += 1) { await usar(env, 'crm_propor_envio_recibo', { id: R2, enviar_em: '2027-01-05 09:00' }); await sim(env); }
  assert.deepEqual(mensagens(env).map(m => [m.receipt_id, m.status]), [[R2, 'cancelado'], [R2, 'agendado']]);
});

test('lembretes: muda só os campos pedidos, com o tipo certo', async () => {
  const env = ambiente();
  const cfg = () => JSON.parse(env.CRM_DB.banco.prepare(`SELECT value FROM settings WHERE key = 'company'`).get().value);
  await assert.rejects(usar(env, 'crm_propor_lembretes', { avisar_contas: true }), /whatsapp_aviso/);
  await assert.rejects(usar(env, 'crm_propor_lembretes', { dias_antes_contas: 99 }), /0 a 15/);
  await usar(env, 'crm_propor_lembretes', { dias_antes_contas: 2, avisar_contas: true, whatsapp_aviso: '92999990000' });
  assert.equal(cfg().expenseAlertEnabled, undefined);
  await sim(env);
  assert.deepEqual(cfg(), { companyName: 'Teste', expenseAlertDays: 2, expenseAlertEnabled: true, expenseAlertPhone: '5592999990000' });
});

test('cobrança automática: liga só o cliente pedido, depois do sim, e mostra lembretes e atrasados', async () => {
  const env = ambiente(), b = env.CRM_DB.banco;
  const cliente = () => ({ ...b.prepare('SELECT billing_auto, late_fee_percent, late_interest_percent FROM clients WHERE id = ?').get(C1) });
  await assert.rejects(usar(env, 'crm_propor_cobranca_automatica', { cliente_id: C1, multa: 50 }), /0 a 20/);
  await assert.rejects(usar(env, 'crm_propor_cobranca_automatica', { cliente_id: C1, ligar: false }), /Nada mudaria/);
  assert.match(await usar(env, 'crm_propor_cobranca_automatica', { cliente_id: C1, ligar: true, multa: 2 }), /DESLIGADA: nenhum lembrete sai/);
  assert.equal(cliente().billing_auto, 0, 'propor não grava');
  await sim(env);
  assert.deepEqual(cliente(), { billing_auto: 1, late_fee_percent: 2, late_interest_percent: null });
  const hoje = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);
  const menos = n => new Date(Date.parse(`${hoje}T12:00:00Z`) - n * 864e5).toISOString().slice(0, 10);
  b.exec('DELETE FROM transactions');
  const nova = b.prepare(`INSERT INTO transactions (id, type, description, client_id, client_name, amount, competence_date, due_date, status) VALUES (?, 'entrada', ?, ?, 'Cliente Um', 1000, ?, ?, 'pendente')`);
  nova.run('a', 'Vencida', C1, menos(30), menos(30)); nova.run('b', 'De hoje', C1, hoje, hoje);
  assert.match(await usar(env, 'crm_listar_atrasados'), /1 atrasada\(s\): original R\$\s1\.000,00, total com multa e juros R\$\s1\.030,00/);
  b.exec("INSERT INTO whatsapp_schedule (id, client_name, phone, message, scheduled_at, status, error, created_by, created_at) VALUES ('cobranca-b-2', 'Cliente Um', '1', 'x', '2026-12-25T13:00:00Z', 'cancelado', 'já está paga', 'cobranca', 'x')");
  const texto = await usar(env, 'crm_listar_lembretes');
  assert.match(texto, /De hoje[^\n]*09:00, 13:00, 17:00/); assert.match(texto, /2º[^\n]*já está paga/); assert.doesNotMatch(texto, /Vencida/);
});

test('categorias: cria, usa no lançamento, renomeia e apaga sem perder o lançamento', async () => {
  const env = ambiente();
  const cats = () => env.CRM_DB.banco.prepare('SELECT name, type FROM categories ORDER BY name').all().map(c => `${c.name}/${c.type}`);
  const idDe = nome => env.CRM_DB.banco.prepare('SELECT id FROM categories WHERE name = ?').get(nome).id;
  await assert.rejects(usar(env, 'crm_propor_categoria', { tipo: 'despesa', nome: 'ALUGUEL' }), /Já existe/);
  await assert.rejects(usar(env, 'crm_propor_categoria', { nome: 'Sem tipo' }), /tipo/);
  await usar(env, 'crm_propor_categoria', { tipo: 'despesa', nome: 'Internet' });
  assert.deepEqual(cats(), ['Aluguel/saida'], 'propor não grava');
  await sim(env);
  assert.deepEqual(cats(), ['Aluguel/saida', 'Internet/saida']);
  await usar(env, 'crm_propor_lancamento', { tipo: 'despesa', descricao: 'Fibra', valor: 100, vencimento: '2027-01-05', categoria: 'internet' });
  await sim(env);
  const fibra = () => env.CRM_DB.banco.prepare(`SELECT category_id FROM transactions WHERE description = 'Fibra'`).get().category_id;
  const internet = idDe('Internet');
  // Os ids de teste das categorias antigas não são UUID; o da nova é.
  assert.equal(fibra(), internet);
  await usar(env, 'crm_propor_categoria', { id: internet, nome: 'Internet e telefone' });
  await sim(env);
  assert.ok(cats().includes('Internet e telefone/saida'));
  assert.match(await usar(env, 'crm_listar_categorias'), /Internet e telefone \| saída \(despesas\) \| 1/);
  assert.match(await usar(env, 'crm_propor_categoria', { id: internet, apagar: true }), /1 lançamento\(s\) ficam sem categoria/);
  await sim(env);
  assert.equal(fibra(), null);
  assert.deepEqual(cats(), ['Aluguel/saida']);
});

test('resumo do mês prevê o que se repete e avisa quando fica abaixo do mínimo', async () => {
  const env = ambiente();
  const b = env.CRM_DB.banco;
  b.exec('DELETE FROM transactions');
  const hoje = new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10), mes = hoje.slice(0, 7);
  const depois = new Date(Date.UTC(+mes.slice(0, 4), +mes.slice(5, 7), 1)).toISOString().slice(0, 7);
  b.prepare(`INSERT INTO transactions (id, type, description, amount, competence_date, due_date, paid_at, status, recurrence)
    VALUES ('a', 'saida', 'Fibra', 100, ?1, ?1, ?1, 'pago', 'monthly'), ('b', 'entrada', 'Parada', 900, '2020-01-10', '2020-01-10', '2020-01-10', 'pago', 'monthly')`).run(`${mes}-01`);
  await usar(env, 'crm_propor_lembretes', { avisar_mes_apertado: true, minimo_do_mes: 500, whatsapp_aviso: '92999990000' });
  await sim(env);
  const texto = await usar(env, 'crm_resumo_financeiro', { mes: depois });
  assert.match(texto, /Ainda vai sair: R\$\s100,00/);
  assert.match(texto, /ATENÇÃO: o mês deve fechar em -R\$\s100,00, abaixo do mínimo de R\$\s500,00/);
  assert.match(texto, /1 lançamento\(s\) que se repetem estão parados[^\n]*Parada/);
});
