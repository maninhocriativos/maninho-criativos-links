import test from 'node:test';
import assert from 'node:assert/strict';

import { documentoValido } from '../workers/mcp/crm-escrita.js';
import { approveAndRun } from '../workers/mcp/approvals.js';
import { estadoDoPainel } from '../workers/mcp/painel.js';
import { proximaData } from '../workers/mcp/financas.js';
import { ambiente, id, linhaDe, ultima, usar } from './helpers-mcp-crm.js';

const C1 = '00000000-0000-4000-8000-0000000000c1';
const FUTURO = '2999-01-10';
const nova = { tipo: 'cobranca', descricao: 'Logo novo', valor: 1250.5, vencimento: FUTURO };
const sim = (env, resposta = 'sim') => usar(env, 'aprovar_acao', { ids: [ultima(env).id], fala_do_proprietario: resposta });
const todas = (env, tabela) => env.CRM_DB.banco.prepare(`SELECT * FROM ${tabela}`).all().map(l => ({ ...l }));
const nenhuma = env => todas(env, 'whatsapp_schedule').length === 0;

test('despesa: só entra no CRM depois do sim, em reais, e uma vez só', async () => {
  const env = ambiente();
  const texto = await usar(env, 'crm_propor_lancamento', { tipo: 'despesa', descricao: 'Internet', valor: 99.9, vencimento: FUTURO, categoria: 'aluguel', recorrencia: 'monthly' });
  assert.match(texto, /Posso executar/);
  assert.match(texto, /99,90/);
  const antes = todas(env, 'transactions').length;
  assert.match(await sim(env), /1 de 1/);
  assert.match(await sim(env), /0 de 1/);
  const linhas = todas(env, 'transactions');
  assert.equal(linhas.length, antes + 1);
  const l = linhas.at(-1);
  assert.deepEqual([l.type, l.amount, l.status, l.recurrence, l.category_id, l.competence_date], ['saida', 99.9, 'pendente', 'monthly', 'cat1', FUTURO]);
  assert.ok(nenhuma(env), 'despesa não manda mensagem');
  assert.match(await usar(env, 'crm_listar_despesas'), /Internet/);
});

test('cobrança com mensagem: a prévia mostra número e texto, e os dois gravam juntos', async () => {
  const env = ambiente();
  const texto = await usar(env, 'crm_propor_lancamento', { ...nova, cliente_id: C1, enviar_em: 'agora' });
  assert.match(texto, /5592999990000/);
  assert.match(texto, /Cliente \| Um.*1\.250,50/s);
  assert.match(texto, /link de pagamento, criado na hora do envio/);
  assert.ok(nenhuma(env));
  await sim(env);
  const [m] = todas(env, 'whatsapp_schedule');
  assert.equal(m.status, 'agendado');
  assert.equal(m.transaction_id, todas(env, 'transactions').at(-1).id);
  assert.match(m.message, /\{link\}/, 'o CRM troca o link na hora do envio');
  assert.match(await usar(env, 'crm_listar_mensagens'), /agendado/);
});

test('se a mensagem não puder ser gravada, a cobrança também não fica', async () => {
  const env = ambiente();
  await usar(env, 'crm_propor_lancamento', { ...nova, cliente_id: C1, enviar_em: 'agora' });
  const antes = todas(env, 'transactions').length;
  env.CRM_DB.banco.exec('DROP TABLE whatsapp_schedule');
  assert.match(await sim(env), /0 de 1/);
  assert.equal(todas(env, 'transactions').length, antes);
});

test('dado errado nunca vira proposta', async () => {
  const env = ambiente();
  const erros = [
    [{ ...nova, valor: '1250' }, /valor/], [{ ...nova, valor: 10.999 }, /casas decimais/], [{ ...nova, valor: -1 }, /valor/],
    [{ ...nova, vencimento: '2026-02-30' }, /calendário/], [{ ...nova, tipo: 'saida' }, /tipo/],
    [{ ...nova, categoria: 'Não existe' }, /categoria/], [{ ...nova, cliente_id: id(9) }, /Cliente não encontrado/],
    [{ ...nova, enviar_em: 'agora' }, /cliente_id/], [{ ...nova, cliente_id: C1, enviar_em: '2020-01-01 09:00' }, /já passou/],
    [{ ...nova, cliente_id: C1, enviar_em: 'amanhã' }, /Manaus/], [{ ...nova, tipo: 'despesa', cliente_id: C1, enviar_em: 'agora' }, /cobrança em aberto/],
    [{ ...nova, situacao: 'pago' }, /data_pagamento/],
  ];
  for (const [args, motivo] of erros) await assert.rejects(() => usar(env, 'crm_propor_lancamento', args), motivo, JSON.stringify(args));
  assert.equal(env.DB.banco.prepare('SELECT COUNT(*) n FROM mcp_actions').get().n, 0);
});

test('cobrar no WhatsApp: paga não cobra, e pagar antes do sim impede o envio', async () => {
  const env = ambiente();
  await assert.rejects(() => usar(env, 'crm_propor_mensagem_cobranca', { id: id(4), enviar_em: 'agora' }), /já está como "pago"/);
  await assert.rejects(() => usar(env, 'crm_propor_mensagem_cobranca', { id: id(5), enviar_em: 'agora' }), /não encontrada/, 'despesa não se cobra');
  await usar(env, 'crm_propor_mensagem_cobranca', { id: id(3), enviar_em: 'agora' });
  env.CRM_DB.banco.prepare("UPDATE transactions SET status = 'pago' WHERE id = ?").run(id(3));
  assert.match(await sim(env), /não está mais em aberto/);
  assert.ok(nenhuma(env));
});

test('horário marcado é o de Manaus e o texto do cliente não injeta nada', async () => {
  const env = ambiente();
  const daqui = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
  await usar(env, 'crm_propor_mensagem_cobranca', { id: id(3), enviar_em: `${daqui} 09:00`, mensagem: 'Oi {nome}, $& {valor}' });
  await sim(env);
  const [m] = todas(env, 'whatsapp_schedule');
  assert.equal(m.scheduled_at, `${daqui}T13:00:00.000Z`);
  assert.equal(m.message, 'Oi Cliente | Um, $& {valor}', 'o CRM põe o valor do dia no envio');
  assert.match(await usar(env, 'crm_propor_mensagem_cobranca', { id: id(3), enviar_em: 'agora' }), /já existe uma mensagem/);
});

test('alterar: troca só o pedido, descarta o link antigo e não grava por cima', async () => {
  const env = ambiente();
  env.CRM_DB.banco.prepare("UPDATE transactions SET payment_link = 'https://checkout.infinitepay.io/x', notes = 'fica' WHERE id = ?").run(id(1));
  assert.match(await usar(env, 'crm_propor_alteracao', { id: id(1), valor: 350 }), /300,10[\s\S]*350,00/);
  await sim(env);
  const l = linhaDe(env, 1);
  assert.deepEqual([l.amount, l.payment_link, l.notes, l.status], [350, null, 'fica', 'pendente']);

  await usar(env, 'crm_propor_alteracao', { id: id(1), descricao: 'Outra' });
  env.CRM_DB.banco.prepare("UPDATE transactions SET updated_at = 'mexeram' WHERE id = ?").run(id(1));
  assert.match(await sim(env), /mudou no CRM/);
  await assert.rejects(() => usar(env, 'crm_propor_alteracao', { id: id(4), valor: 1 }), /já está pago/);
  await assert.rejects(() => usar(env, 'crm_propor_alteracao', { id: id(3), valor: 50 }), /Nada mudaria/);

  await usar(env, 'crm_propor_alteracao', { id: id(5), cancelar: true });
  await sim(env);
  assert.equal(linhaDe(env, 5).status, 'cancelado');
});

test('baixa de despesa não alcança cobrança, e vice-versa', async () => {
  const env = ambiente();
  const dados = { data_pagamento: '2026-12-01', forma_pagamento: 'pix' };
  await assert.rejects(() => usar(env, 'crm_propor_baixa_despesa', { id: id(1), ...dados }), /não encontrada/);
  await assert.rejects(() => usar(env, 'crm_propor_baixa_cobranca', { id: id(5), ...dados }), /não encontrada/);
  await usar(env, 'crm_propor_baixa_despesa', { id: id(5), ...dados });
  assert.match(await sim(env), /Despesa do CRM baixada/);
  assert.equal(linhaDe(env, 5).status, 'pago');
});

test('próxima da recorrência respeita o fim do mês e não duplica', async () => {
  assert.equal(proximaData('2027-01-31', 'monthly'), '2027-02-28');
  assert.equal(proximaData('2026-12-15', 'monthly'), '2027-01-15');
  assert.equal(proximaData('2028-02-29', 'annual'), '2029-02-28');
  assert.equal(proximaData('2026-12-25', 'weekly'), '2027-01-01');
  const env = ambiente();
  await usar(env, 'crm_propor_proxima', { id: id(1) });
  await sim(env);
  const l = todas(env, 'transactions').at(-1);
  assert.deepEqual([l.due_date, l.status, l.amount, l.payment_link], ['2026-07-01', 'pendente', 300.1, null]);
  await assert.rejects(() => usar(env, 'crm_propor_proxima', { id: id(1) }), /já existe/);
  await assert.rejects(() => usar(env, 'crm_propor_proxima', { id: id(3) }), /não é recorrente/);
});

test('cliente: valida documento, evita repetido e altera só o que veio', async () => {
  assert.ok(documentoValido('529.982.247-25') && documentoValido('11.222.333/0001-81'));
  assert.ok(!documentoValido('111.111.111-11') && !documentoValido('529.982.247-26'));
  const env = ambiente();
  await assert.rejects(() => usar(env, 'crm_propor_cliente', { nome: 'Novo', documento: '123' }), /não é válido/);
  await usar(env, 'crm_propor_cliente', { nome: 'Novo', documento: '529.982.247-25', whatsapp: '(92) 98888-0000', dia_pagamento: 5 });
  assert.match(await sim(env), /criado no CRM/);
  await assert.rejects(() => usar(env, 'crm_propor_cliente', { nome: 'Outro', documento: '52998224725' }), /Já existe um cliente/);
  await usar(env, 'crm_propor_cliente', { id: C1, email: 'novo@exemplo.com' });
  await sim(env);
  const c = todas(env, 'clients').find(l => l.id === C1);
  assert.deepEqual([c.email, c.payment_day, c.name], ['novo@exemplo.com', 10, 'Cliente | Um']);
});

test('orçamento: muda a situação e soma a anotação', async () => {
  const env = ambiente();
  for (const anotacao of ['Ligar amanhã', 'Já liguei']) {
    await usar(env, 'crm_propor_orcamento', { id: 1, situacao: 'negotiation', anotacao });
    assert.match(await sim(env), /1 de 1/);
  }
  const lead = env.DB.banco.prepare('SELECT status, internal_notes FROM leads WHERE id = 1').get();
  assert.deepEqual({ ...lead }, { status: 'negotiation', internal_notes: 'Ligar amanhã\nJá liguei' });
});

const CLIENTE = '00000000-0000-4000-8000-0000000000c1';
const doBanco = (env, sql) => env.CRM_DB.banco.prepare(sql).all().map(l => ({ ...l }));

test('recibo: puxa da cobrança, usa a assinatura salva e grava junto com o envio', async () => {
  const env = ambiente();
  env.CRM_DB.banco.exec("INSERT INTO signatures VALUES ('velha', 'x', '', '2026-01-01', '2026-02-01'), ('atual', 'ASSINATURA-SECRETA', '', '2026-02-01', NULL)");
  const texto = await usar(env, 'crm_propor_recibo', { cobranca_id: id(4), forma_pagamento: 'pix', data: '2026-05-01', enviar_em: '2099-01-05 09:00' }).catch(e => e.message);
  assert.match(texto, /longe demais/);
  const amanha = new Date(Date.now() + 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Manaus' });
  const previa = await usar(env, 'crm_propor_recibo', { cobranca_id: id(4), forma_pagamento: 'pix', data: '2026-05-01', enviar_em: `${amanha} 09:00` });
  assert.match(previa, /R\$\s1\.000,00/);
  assert.match(previa, /a salva em Recibos/);
  assert.match(previa, /5592999990000/);
  assert.doesNotMatch(previa, /ASSINATURA-SECRETA/);
  assert.equal(doBanco(env, 'SELECT * FROM receipts').length, 1, 'propor não grava');
  await approveAndRun(env, ultima(env).id, 'dono');
  const [r] = doBanco(env, "SELECT * FROM receipts WHERE signature_id = 'atual'");
  assert.deepEqual([r.client_name, r.amount, r.transaction_id, r.has_file, r.service_description], ['Cliente | Um', 1000, id(4), 1, 'Lançamento 4']);
  assert.match(r.number, /^REC-\d{4}-[0-9A-F]{8}$/);
  assert.equal(JSON.parse(r.snapshot).empresa.companyName, 'Teste');
  const [m] = doBanco(env, 'SELECT * FROM whatsapp_schedule');
  assert.deepEqual([m.receipt_id, m.transaction_id, m.status, m.scheduled_at], [r.id, null, 'agendado', `${amanha}T13:00:00.000Z`]);
});

test('recibo: avisa o que falta e recusa despesa, cancelada e dado incompleto', async () => {
  const env = ambiente();
  const previa = await usar(env, 'crm_propor_recibo', { cobranca_id: id(1), forma_pagamento: 'pix' });
  assert.match(previa, /não há assinatura salva/);
  assert.match(previa, /ainda não está paga/);
  assert.match(previa, /não envia, só emite/);
  for (const [args, erro] of [
    [{ cobranca_id: id(5), forma_pagamento: 'pix' }, /não de despesa/], [{ cobranca_id: id(6), forma_pagamento: 'pix' }, /cancelada/],
    [{ servico: 'Arte', valor: 10, forma_pagamento: 'pix' }, /cliente_id/], [{ cliente_id: CLIENTE, servico: 'Arte', valor: 10 }, /forma_pagamento/],
    [{ cliente_id: CLIENTE, servico: 'Arte', forma_pagamento: 'pix' }, /valor/],
  ]) await assert.rejects(() => usar(env, 'crm_propor_recibo', args), erro);
});

test('recibo com envio não sai direto só com a permissão de emitir', async () => {
  const env = ambiente();
  env.DB.banco.exec("INSERT INTO mcp_tool_policy (tool, mode) VALUES ('crm.recibo.criar', 'automatico')");
  const args = { cliente_id: CLIENTE, servico: 'Arte', valor: 10, forma_pagamento: 'pix' };
  assert.match(await usar(env, 'crm_propor_recibo', args), /^## Feito/);
  assert.match(await usar(env, 'crm_propor_recibo', { ...args, enviar_em: 'agora' }), /^## Proposta registrada/);
  assert.equal(doBanco(env, 'SELECT * FROM whatsapp_schedule').length, 0);
});

test('histórico vem em páginas, com a contagem de cada situação', async () => {
  const env = ambiente();
  const por = env.DB.banco.prepare("INSERT INTO mcp_actions (id, tool, title, status, created_at, decided_at) VALUES (?, 'x', ?, ?, ?, ?)");
  for (let n = 1; n <= 21; n += 1) { const dia = `2026-12-${String(n).padStart(2, '0')}`; por.run(`a${n}`, `T${n}`, n % 7 ? 'executed' : 'rejected', dia, dia); }
  por.run('p', 'espera', 'pending', '2026-12-30', null);
  const um = await estadoDoPainel(env, { pagina: 1, situacao: null, porPagina: 9 });
  assert.deepEqual([um.historico.length, um.historico[0].title, um.pagina], [9, 'T21', 1]);
  assert.deepEqual(um.contagem, { executed: 18, rejected: 3 });
  assert.equal((await estadoDoPainel(env, { pagina: 3, situacao: null, porPagina: 9 })).historico.length, 3);
  const alem = await estadoDoPainel(env, { pagina: 99, situacao: 'rejected', porPagina: 9 });
  assert.deepEqual([alem.pagina, alem.historico.map(h => h.title)], [1, ['T21', 'T14', 'T7']]);
});
