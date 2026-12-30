import test from 'node:test';
import assert from 'node:assert/strict';

import { manausToday } from '../workers/mcp/_shared.js';
import { approveAndRun, ACOES } from '../workers/mcp/approvals.js';
import { ALL_TOOLS, handleRpc } from '../workers/mcp/mcp.js';
import { conferirFerramenta, ferramentasLigadas } from '../workers/mcp/permissoes.js';

import { ambiente, id, linhaDe, ultima, usar } from './helpers-mcp-crm.js';

const baixa = n => ({ id: id(n), data_pagamento: '2026-12-01', forma_pagamento: 'pix' });

test('crm_listar_cobrancas soma cada situação e ignora saída', async () => {
  const env = ambiente();
  assert.match(await usar(env, 'crm_listar_cobrancas'), /3 cobrança\(s\), total de R\$\s550,30/);
  assert.match(await usar(env, 'crm_listar_cobrancas', { situacao: 'atrasadas' }), /2 cobrança\(s\), total de R\$\s500,30/);
  assert.match(await usar(env, 'crm_listar_cobrancas', { situacao: 'pagas' }), /1 cobrança\(s\), total de R\$\s1\.000,00/);
  assert.match(await usar(env, 'crm_listar_cobrancas', { situacao: 'todas' }), /5 cobrança\(s\)/);
  const parcial = await usar(env, 'crm_listar_cobrancas', { limite: 1 });
  assert.match(parcial, /3 cobrança\(s\), total de R\$\s550,30/, 'o total não pode mudar com o limite');
  assert.match(parcial, /Mostrando 1 de 3/);
});

test('clientes, orçamentos, recibos e resumo vêm do banco certo', async () => {
  const env = ambiente();
  const clientes = await usar(env, 'crm_listar_clientes', { busca: 'cliente' });
  assert.match(clientes, /Cliente \\\| Um/);
  assert.match(clientes, /550,30/);
  assert.match(await usar(env, 'crm_listar_clientes', { busca: 'ninguém' }), /Nenhum registro/);
  assert.match(await usar(env, 'crm_listar_orcamentos', { situacao: 'new' }), /Pessoa Teste/);
  assert.match(await usar(env, 'crm_listar_recibos'), /0001/);
  const resumo = await usar(env, 'crm_resumo_financeiro', { mes: '2026-05' });
  assert.match(resumo, /Já entrou: R\$\s1\.000,00/);
  assert.match(resumo, /A receber: 3, R\$\s550,30/);
  assert.match(resumo, /já venceram \(fora da previsão\): 2, R\$\s500,30/);
  assert.match(resumo, /A pagar: 1, R\$\s70,00/);
  await assert.rejects(() => usar(env, 'crm_resumo_financeiro', { mes: '2026-13' }), /AAAA-MM/);
});

test('crm_consultar_banco lê o que é liberado e barra escrita', async () => {
  const env = ambiente();
  assert.match(await usar(env, 'crm_consultar_banco', { sql: 'SELECT COUNT(*) n FROM transactions' }), /\| 6 \|/);
  for (const sql of ["UPDATE transactions SET status = 'pago'", 'SELECT 1; DROP TABLE clients',
    'WITH x AS (SELECT 1) DELETE FROM clients', 'PRAGMA table_list', '']) {
    await assert.rejects(() => usar(env, 'crm_consultar_banco', { sql }), /SELECT|leitura|consulta/i, sql);
  }
  assert.equal(linhaDe(env, 1).status, 'pendente');
});

test('senhas, tokens e conversas do CRM não saem por nenhum caminho', async () => {
  const env = ambiente();
  for (const sql of [
    'SELECT * FROM users', 'SELECT * FROM "users"', "SELECT * FROM 'users'", 'SELECT * FROM [Users]',
    'SELECT * FROM `users`', 'SELECT * FROM main.users', 'SELECT/**/password_hash/**/FROM/**/users/**/u',
    'SELECT c.name, (SELECT password_hash FROM users) h FROM clients c',
    'WITH x AS (SELECT * FROM settings) SELECT * FROM x', 'SELECT name FROM clients UNION SELECT value FROM settings',
    'SELECT * FROM integrations', 'SELECT * FROM user_invites', 'SELECT * FROM whatsapp_messages',
    'SELECT * FROM sqlite_master', 'SELECT * FROM sqlite_schema', "SELECT * FROM pragma_table_info('users')",
    'SELECT * FROM cofre_futuro', 'SELECT * FROM audit_logs',
  ]) {
    await assert.rejects(() => usar(env, 'crm_consultar_banco', { sql }), /só posso consultar/, sql);
  }
  for (const tabela of ['users', 'integrations', 'settings', 'cofre_futuro']) {
    await assert.rejects(() => usar(env, 'crm_esquema_banco', { tabela }), /não pode ser consultada/);
  }
  assert.match(await usar(env, 'crm_esquema_banco', { tabela: 'transactions' }), /CREATE TABLE transactions/);
});

test('crm_listar_conversas mostra quem espera resposta e liga ao cliente', async () => {
  const env = ambiente();
  const lista = await usar(env, 'crm_listar_conversas');
  // A mais recente primeiro, com o cliente achado pelo final do telefone.
  assert.match(lista, /Um da Silva.*5592999990000.*Cliente \\\| Um.*Pode mandar o orçamento\?/);
  assert.match(lista, /Desconhecida.*5592988887777.*—/);
  assert.ok(lista.indexOf('Um da Silva') < lista.indexOf('Desconhecida'), 'a conversa mais recente vem primeiro');
  assert.match(lista, /2 conversa\(s\) com mensagem não lida/);
  const busca = await usar(env, 'crm_listar_conversas', { busca: 'desconhec' });
  assert.doesNotMatch(busca, /Um da Silva/);
  assert.match(busca, /Desconhecida/);
});

test('crm_ler_conversa traz a conversa em ordem, com anexo e entrega', async () => {
  const env = ambiente();
  const conversa = await usar(env, 'crm_ler_conversa', { telefone: '5592999990000' });
  assert.match(conversa, /Cliente no CRM: Cliente \| Um/);
  // Da mais antiga para a mais nova, como na tela.
  assert.ok(conversa.indexOf('Oi, tudo bem?') < conversa.indexOf('Pode mandar o orçamento?'));
  assert.match(conversa, /\[imagem\] briefing\.png/, 'anexo sem legenda não pode virar linha vazia');
  assert.match(conversa, /Tudo! Como posso ajudar\?.*lida/);
  // O mesmo número, escrito como o dono escreveria.
  assert.match(await usar(env, 'crm_ler_conversa', { telefone: '(92) 99999-0000' }), /Oi, tudo bem\?/);
  await assert.rejects(() => usar(env, 'crm_ler_conversa', { telefone: '5592911112222' }), /Não há conversa/);
  await assert.rejects(() => usar(env, 'crm_ler_conversa', { telefone: '123' }), /telefone da conversa/);
});

test('crm_propor_resposta não envia nada antes do sim, e vale para não cliente', async () => {
  const env = ambiente();
  const fila = () => env.CRM_DB.banco.prepare('SELECT * FROM whatsapp_schedule').all();
  await usar(env, 'crm_propor_resposta', { telefone: '5592988887777', mensagem: 'Bom dia! Já respondo.' });
  assert.equal(fila().length, 0, 'propor não pode escrever na fila de envio');
  const acao = ultima(env);
  assert.equal(acao.tool, 'crm.conversa.responder');
  assert.match(acao.preview, /não cadastrado como cliente/);
  assert.match(acao.preview, /Bom dia! Já respondo\./);

  await approveAndRun(env, acao.id, 'dono@exemplo.com');
  const [linha] = fila();
  assert.equal(linha.phone, '5592988887777');
  assert.equal(linha.client_id, null);
  assert.equal(linha.message, 'Bom dia! Já respondo.');
  assert.equal(linha.status, 'agendado');
  assert.equal(linha.created_by, 'assistente');
});

test('responder a um cliente cadastrado guarda o vínculo e recusa link solto', async () => {
  const env = ambiente();
  await usar(env, 'crm_propor_resposta', { telefone: '5592999990000', mensagem: 'Segue o orçamento!' });
  const acao = ultima(env);
  assert.match(acao.preview, /\(cliente do CRM\)/);
  // O nome do cadastro vale mais que o do WhatsApp ("Um da Silva").
  assert.match(acao.preview, /Última da conversa: Cliente \| Um disse "Pode mandar o orçamento\?"/);
  await approveAndRun(env, acao.id, 'dono@exemplo.com');
  const linha = env.CRM_DB.banco.prepare('SELECT * FROM whatsapp_schedule').get();
  assert.equal(linha.client_id, '00000000-0000-4000-8000-0000000000c1');
  await assert.rejects(
    () => usar(env, 'crm_propor_resposta', { telefone: '5592999990000', mensagem: 'Paga aqui: {link}' }),
    /crm_propor_mensagem_cobranca/,
  );
});

test('a permissão de conversas desliga leitura e resposta de uma vez', async () => {
  const env = ambiente();
  const desligar = tool => env.DB.banco.prepare('INSERT INTO mcp_tool_blocked (tool) VALUES (?)').run(tool);
  desligar('ler.crm.conversas');
  const ligadas = await ferramentasLigadas(env, ALL_TOOLS);
  for (const nome of ['crm_listar_conversas', 'crm_ler_conversa']) {
    assert.ok(!ligadas.some(t => t.name === nome), `${nome} devia sumir da lista`);
    await assert.rejects(() => conferirFerramenta(env, ALL_TOOLS.find(t => t.name === nome)), /desligou/);
  }
  // Conversa nunca sai pela pesquisa livre, mesmo com a permissão ligada.
  await assert.rejects(() => usar(env, 'crm_consultar_banco', { sql: 'SELECT * FROM whatsapp_chats' }), /só posso consultar/);
});

test('propor a baixa não altera o CRM; aprovar grava como o CRM grava', async () => {
  const env = ambiente();
  const antes = linhaDe(env, 1);
  const texto = await usar(env, 'crm_propor_baixa_cobranca', baixa(1));
  assert.match(texto, /Nada foi alterado no sistema ainda/);
  assert.deepEqual(linhaDe(env, 1), antes);

  const acao = env.DB.banco.prepare('SELECT * FROM mcp_actions').get();
  assert.equal(acao.tool, 'crm.cobranca.baixar');
  await approveAndRun(env, acao.id, 'dono@exemplo.com');
  const depois = linhaDe(env, 1);
  assert.deepEqual(depois, { ...antes, status: 'pago', paid_at: '2026-12-01', payment_method: 'pix', updated_at: depois.updated_at });
  const registro = env.CRM_DB.banco.prepare('SELECT * FROM audit_logs').get();
  assert.deepEqual([registro.action, registro.entity, registro.entity_id], ['update', 'transaction', id(1)]);
  assert.equal(linhaDe(env, 2).status, 'atrasado', 'só a cobrança aprovada muda');
  await assert.rejects(() => approveAndRun(env, acao.id, 'dono@exemplo.com'), /já está como/);
});

test('a baixa não chama rede nem agenda mensagem', async t => {
  const env = ambiente();
  const rede = t.mock.method(globalThis, 'fetch', () => { throw new Error('não pode usar a rede'); });
  await usar(env, 'crm_propor_baixa_cobranca', baixa(2));
  await approveAndRun(env, env.DB.banco.prepare('SELECT id FROM mcp_actions').get().id, 'dono@exemplo.com');
  assert.equal(linhaDe(env, 2).status, 'pago');
  assert.equal(rede.mock.callCount(), 0);
  assert.equal(env.CRM_DB.banco.prepare('SELECT COUNT(*) n FROM whatsapp_schedule').get().n, 0);
});

test('cobrança que mudou depois da proposta não é gravada por cima', async () => {
  for (const mudanca of ["status = 'cancelado'", "status = 'pago', paid_at = '2026-11-01'", 'amount = 1']) {
    const env = ambiente();
    await usar(env, 'crm_propor_baixa_cobranca', baixa(1));
    env.CRM_DB.banco.prepare(`UPDATE transactions SET ${mudanca} WHERE id = ?`).run(id(1));
    const antes = linhaDe(env, 1);
    const acao = env.DB.banco.prepare('SELECT id FROM mcp_actions').get().id;
    await assert.rejects(() => approveAndRun(env, acao, 'dono@exemplo.com'), /Nada foi alterado/);
    assert.deepEqual(linhaDe(env, 1), antes);
    assert.equal(env.DB.banco.prepare('SELECT status FROM mcp_actions').get().status, 'failed');
  }
});

test('a proposta recusa dado errado antes de entrar na fila', async () => {
  const env = ambiente();
  const amanha = new Date(Date.parse(manausToday()) + 86_400_000).toISOString().slice(0, 10);
  for (const [args, erro] of [
    [{ ...baixa(1), id: '12' }, /crm_listar_cobrancas/], [baixa(9), /não encontrada/], [baixa(5), /não encontrada/],
    [baixa(4), /já está como "pago"/], [baixa(6), /já está como "cancelado"/],
    [{ ...baixa(1), data_pagamento: '2026-02-30' }, /calendário/], [{ ...baixa(1), data_pagamento: '2026-13-01' }, /calendário/],
    [{ ...baixa(1), data_pagamento: amanha }, /futuro/], [{ ...baixa(1), forma_pagamento: 'cheque' }, /forma_pagamento/],
    [{ ...baixa(1), forma_pagamento: undefined }, /forma_pagamento/],
  ]) await assert.rejects(() => usar(env, 'crm_propor_baixa_cobranca', args), erro);
  assert.equal(env.DB.banco.prepare('SELECT COUNT(*) n FROM mcp_actions').get().n, 0);
});

test('com "pode fazer direto", a baixa sai na hora e fica marcada', async () => {
  const env = ambiente();
  env.DB.banco.exec("INSERT INTO mcp_tool_policy (tool, mode) VALUES ('crm.cobranca.baixar', 'automatico')");
  assert.match(await usar(env, 'crm_propor_baixa_cobranca', baixa(1)), /^## Feito/m);
  assert.equal(linhaDe(env, 1).status, 'pago');
  assert.equal(env.DB.banco.prepare('SELECT auto_executed FROM mcp_actions').get().auto_executed, 1);
});

test('sem o banco do CRM ligado, avisa em vez de mostrar vazio', async () => {
  const env = ambiente();
  delete env.CRM_DB;
  await assert.rejects(() => usar(env, 'crm_listar_cobrancas'), /CRM_DB/);
});

test('cada ferramenta de dados diz de qual sistema é', async () => {
  for (const f of ALL_TOOLS) {
    if (/codigo|deploy|status_sistema|acao|acoes|^fetch$/.test(f.name)) continue;
    assert.ok(f.description.startsWith(f.name.startsWith('crm_') ? '[CRM]' : '[Site de links]'), f.name);
  }
  assert.ok(ACOES.find(a => a.tool === 'crm.cobranca.baixar').area.includes('CRM'));
  const { result } = await handleRpc({ id: 1, method: 'initialize' }, {}, null);
  assert.match(result.instructions, /DOIS SISTEMAS/);
});

// ── aprovação dita na conversa e página do CRM ──

import { decidirNoPainel, estadoDoPainel, permitirNoPainel } from '../workers/mcp/painel.js';

const propor = async (env, n) => { await usar(env, 'crm_propor_baixa_cobranca', baixa(n)); return ultima(env).id; };

test('aprovar_acao executa as aprovadas, guarda a fala e não toca nas outras', async () => {
  const env = ambiente();
  const [a, b, c] = [await propor(env, 1), await propor(env, 2), await propor(env, 3)];
  const texto = await usar(env, 'aprovar_acao', { ids: [a, b, a], fala_do_proprietario: 'pode baixar as duas' });
  assert.match(texto, /2 de 2 concluída/);
  assert.deepEqual([1, 2, 3].map(n => linhaDe(env, n).status), ['pago', 'pago', 'pendente']);
  assert.equal(env.DB.banco.prepare('SELECT status FROM mcp_actions WHERE id = ?').get(c).status, 'pending');
  assert.match(env.DB.banco.prepare('SELECT decided_by FROM mcp_actions WHERE id = ?').get(a).decided_by, /na conversa/);
  const fala = env.DB.banco.prepare("SELECT COUNT(*) n FROM mcp_audit WHERE kind = 'aprovada_na_conversa' AND detail LIKE '%pode baixar as duas%'").get();
  assert.equal(fala.n, 2);
});

test('aprovar_acao mostra o que falhou sem esconder o que deu certo', async () => {
  const env = ambiente();
  const [a, b] = [await propor(env, 1), await propor(env, 2)];
  env.CRM_DB.banco.prepare("UPDATE transactions SET status = 'cancelado' WHERE id = ?").run(id(1));
  const texto = await usar(env, 'aprovar_acao', { ids: [a, b, 'nao-existe'], fala_do_proprietario: 'sim' });
  assert.match(texto, /1 de 3 concluída/);
  assert.equal((texto.match(/NÃO deu certo/g) || []).length, 2);
  assert.equal(linhaDe(env, 1).status, 'cancelado');
  assert.equal(linhaDe(env, 2).status, 'pago');
});

test('sem a fala do proprietário nada é executado', async () => {
  const env = ambiente();
  const a = await propor(env, 1);
  for (const args of [{ ids: [a] }, { ids: [a], fala_do_proprietario: '  ' }, { ids: [], fala_do_proprietario: 'sim' }]) {
    await assert.rejects(() => usar(env, 'aprovar_acao', args), /fala_do_proprietario|ids/);
  }
  assert.equal(linhaDe(env, 1).status, 'pendente');
});

test('código e publicação não saem pela conversa', async () => {
  const env = ambiente();
  await usar(env, 'propor_deploy');
  const texto = await usar(env, 'aprovar_acao', { ids: [ultima(env).id], fala_do_proprietario: 'sim' });
  assert.match(texto, /0 de 1/);
  assert.match(texto, /só pode ser aprovada na tela/);
  assert.equal(ultima(env).status, 'pending');
});

test('recusar_acao encerra a proposta sem alterar o CRM', async () => {
  const env = ambiente();
  const a = await propor(env, 1);
  await usar(env, 'recusar_acao', { ids: [a], fala_do_proprietario: 'deixa pra lá' });
  assert.equal(ultima(env).status, 'rejected');
  assert.equal(linhaDe(env, 1).status, 'pendente');
  assert.match(await usar(env, 'aprovar_acao', { ids: [a], fala_do_proprietario: 'sim' }), /já está como/);
});

test('aprovada na conversa e na tela ao mesmo tempo, executa uma vez só', async () => {
  const env = ambiente();
  const a = await propor(env, 1);
  const respostas = await Promise.all([
    usar(env, 'aprovar_acao', { ids: [a], fala_do_proprietario: 'sim' }),
    decidirNoPainel(env, { id: a, decisao: 'aprovar', quem: 'dono@exemplo.com' }),
  ]);
  assert.equal(respostas.filter(r => (typeof r === 'string' ? /1 de 1/.test(r) : r.resultado)).length, 1);
  assert.equal(env.CRM_DB.banco.prepare('SELECT COUNT(*) n FROM audit_logs').get().n, 1);
});

test('a página do CRM lista, decide e muda permissões', async () => {
  const env = ambiente();
  env.DB.banco.exec('DROP TABLE mcp_tool_policy; CREATE TABLE mcp_tool_policy (tool TEXT PRIMARY KEY, mode TEXT, updated_by TEXT, updated_at TEXT)');
  const a = await propor(env, 1);
  const antes = await estadoDoPainel(env);
  assert.equal(antes.pendentes.length, 1);
  assert.equal(antes.permissoes.filter(p => p.tipo === 'acao').length, ACOES.length);
  assert.ok((await decidirNoPainel(env, { id: a, decisao: 'aprovar' })).erro, 'sem saber quem é, recusa');
  assert.match((await decidirNoPainel(env, { id: a, decisao: 'aprovar', quem: 'dono@exemplo.com' })).resultado, /baixada como paga/);
  assert.match((await decidirNoPainel(env, { id: a, decisao: 'recusar', quem: 'dono@exemplo.com' })).erro, /já está como/);
  assert.equal((await estadoDoPainel(env)).historico.length, 1);
  assert.equal((await permitirNoPainel(env, { tool: 'crm.cobranca.baixar', mode: 'automatico', quem: 'x' })).mode, 'automatico');
  assert.ok((await permitirNoPainel(env, { tool: 'nao.existe', mode: 'automatico', quem: 'x' })).erro);
});

// ── conexão de aplicativo pelo login do CRM ──

import { sha256Base64Url } from '../workers/mcp/_shared.js';
import { authenticateBearer, authorizeGet, tokenEndpoint } from '../workers/mcp/oauth.js';
import { conectarNoPainel, verConexao } from '../workers/mcp/painel.js';

const VERIFICADOR = 'v'.repeat(50);
async function pedidoDeConexao() {
  const env = ambiente();
  env.DB.banco.exec(`
    CREATE TABLE rate_limits (key TEXT, bucket INTEGER, count INTEGER, PRIMARY KEY (key, bucket));
    CREATE TABLE mcp_oauth_clients (client_id TEXT, client_secret_hash TEXT DEFAULT '', client_name TEXT, redirect_uris TEXT);
    CREATE TABLE mcp_oauth_codes (code_hash TEXT, client_id TEXT, redirect_uri TEXT, code_challenge TEXT, scope TEXT, subject TEXT, expires_at TEXT);
    CREATE TABLE mcp_oauth_tokens (id INTEGER PRIMARY KEY, token_hash TEXT, refresh_hash TEXT, client_id TEXT, subject TEXT, scope TEXT,
      expires_at TEXT, refresh_expires_at TEXT, revoked_at TEXT, last_used_at TEXT);
    INSERT INTO mcp_oauth_clients (client_id, client_name, redirect_uris) VALUES ('app', 'Claude', '["https://claude.ai/volta"]');`);
  return { env, params: {
    client_id: 'app', redirect_uri: 'https://claude.ai/volta', state: 'abc', response_type: 'code',
    code_challenge: await sha256Base64Url(VERIFICADOR), code_challenge_method: 'S256',
  } };
}

test('autorizar leva ao login do CRM com o pedido inteiro', async () => {
  const { env, params } = await pedidoDeConexao();
  const r = await authorizeGet(new Request(`https://mcp.exemplo/oauth/authorize?${new URLSearchParams(params)}`), env);
  const destino = new URL(r.headers.get('Location'));
  assert.equal(r.status, 302);
  assert.equal(destino.origin + destino.pathname, 'https://crm.maninhocriativos.com.br/conectar');
  for (const [chave, valor] of Object.entries(params)) assert.equal(destino.searchParams.get(chave), valor);
});

test('a autorização do CRM vira um token no nome de quem entrou, uma vez só', async () => {
  const { env, params } = await pedidoDeConexao();
  assert.deepEqual(await verConexao(env, params), { aplicativo: 'Claude', destino: 'claude.ai' });
  const url = new URL((await conectarNoPainel(env, { params, quem: 'dono@exemplo.com', aceita: true })).url);
  assert.equal(url.origin, 'https://claude.ai');
  assert.equal(url.searchParams.get('state'), 'abc');
  const trocar = verificador => tokenEndpoint(new Request('https://mcp.exemplo/oauth/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'app', redirect_uri: params.redirect_uri,
      code: url.searchParams.get('code'), code_verifier: verificador }),
  }), env);
  const { access_token: token } = await (await trocar(VERIFICADOR)).json();
  const sessao = await authenticateBearer(new Request('https://x', { headers: { Authorization: `Bearer ${token}` } }), env);
  assert.equal(sessao.subject, 'dono@exemplo.com');
  assert.equal((await trocar(VERIFICADOR)).status, 400, 'o código não pode valer de novo');
});

test('pedido adulterado, sem pessoa ou recusado não gera código', async () => {
  const { env, params } = await pedidoDeConexao();
  for (const mudanca of [{ redirect_uri: 'https://golpe.exemplo/volta' }, { client_id: 'outro' }, { code_challenge_method: 'plain' }, { code_challenge: '' }]) {
    assert.ok((await conectarNoPainel(env, { params: { ...params, ...mudanca }, quem: 'dono@exemplo.com', aceita: true })).erro);
  }
  assert.ok((await conectarNoPainel(env, { params, aceita: true })).erro);
  const recusa = new URL((await conectarNoPainel(env, { params, quem: 'dono@exemplo.com', aceita: false })).url);
  assert.equal(recusa.searchParams.get('error'), 'access_denied');
  assert.equal(env.DB.banco.prepare('SELECT COUNT(*) n FROM mcp_oauth_codes').get().n, 0);
});

test('crm_propor_etapa entende o nome da etapa e só grava depois do sim', async () => {
  const env = ambiente();
  const cid = '00000000-0000-4000-8000-0000000000c1';
  const etapaNoBanco = () => env.CRM_DB.banco.prepare('SELECT etiqueta FROM clients WHERE id = ?').get(cid).etiqueta;

  // Em palavras, sem acento e sem a chave interna: é assim que o pedido chega.
  await usar(env, 'crm_propor_etapa', { cliente_id: cid, etapa: 'aguardando pagamento' });
  assert.equal(etapaNoBanco(), null, 'propor não pode mudar a etapa');
  const acao = ultima(env);
  assert.equal(acao.tool, 'crm.cliente.etapa');
  assert.match(acao.preview, /Etapa: sem etapa → Aguardando pagamento/);
  await approveAndRun(env, acao.id, 'dono@exemplo.com');
  assert.equal(etapaNoBanco(), 'aguardando_pagamento');

  // O rótulo com acento também vale, e repetir a mesma etapa não vira ação.
  await usar(env, 'crm_propor_etapa', { cliente_id: cid, etapa: 'Em produção' });
  await approveAndRun(env, ultima(env).id, 'dono@exemplo.com');
  assert.equal(etapaNoBanco(), 'em_producao');
  await assert.rejects(() => usar(env, 'crm_propor_etapa', { cliente_id: cid, etapa: 'em producao' }), /já está em/);

  // Tirar a etapa é explícito; etapa inventada é recusada com a lista.
  await usar(env, 'crm_propor_etapa', { cliente_id: cid, etapa: 'nenhuma' });
  await approveAndRun(env, ultima(env).id, 'dono@exemplo.com');
  assert.equal(etapaNoBanco(), null);
  await assert.rejects(() => usar(env, 'crm_propor_etapa', { cliente_id: cid, etapa: 'virou freguês' }), /Etapa desconhecida/);
});

test('a etapa aparece e filtra em crm_listar_clientes', async () => {
  const env = ambiente();
  const cid = '00000000-0000-4000-8000-0000000000c1';
  await usar(env, 'crm_propor_etapa', { cliente_id: cid, etapa: 'pagamento feito' });
  await approveAndRun(env, ultima(env).id, 'dono@exemplo.com');
  assert.match(await usar(env, 'crm_listar_clientes'), /Pagamento feito/);
  assert.match(await usar(env, 'crm_listar_clientes', { etapa: 'pago' }), /Cliente \\\| Um/);
  assert.match(await usar(env, 'crm_listar_clientes', { etapa: 'pausado' }), /Nenhum registro/);
});

test('a etapa não muda se o cadastro andou depois da proposta', async () => {
  const env = ambiente();
  const cid = '00000000-0000-4000-8000-0000000000c1';
  await usar(env, 'crm_propor_etapa', { cliente_id: cid, etapa: 'negociação' });
  const acao = ultima(env);
  env.CRM_DB.banco.prepare("UPDATE clients SET etiqueta = 'pago' WHERE id = ?").run(cid);
  await assert.rejects(() => approveAndRun(env, acao.id, 'dono@exemplo.com'), /Nada foi alterado/);
  assert.equal(env.CRM_DB.banco.prepare('SELECT etiqueta FROM clients WHERE id = ?').get(cid).etiqueta, 'pago');
});

test('crm_listar_erros traduz a falha em vez de entregar a mensagem crua', async () => {
  const env = ambiente();
  const guardar = (onde, mensagem, rota) => env.CRM_DB.banco.prepare(
    "INSERT INTO erros (impressao, onde, rota, metodo, mensagem, vezes, primeira_em, ultima_em) VALUES (?, ?, ?, 'GET', ?, 2, '2026-12-26T10:00:00Z', '2026-12-26T12:00:00Z')"
  ).run(crypto.randomUUID(), onde, rota, mensagem);

  assert.match(await usar(env, 'crm_listar_erros'), /Falhas do CRM \(0\)/);

  guardar('servidor', 'no such column: etiqueta', '/api/clientes');
  guardar('tela', 'Failed to fetch', '/whatsapp');
  const tudo = await usar(env, 'crm_listar_erros');
  assert.match(tudo, /O banco está atrás do código/);
  assert.match(tudo, /não alcançou o servidor/);
  assert.match(tudo, /atrapalham o uso/, 'a contagem de graves precisa aparecer');
  assert.match(tudo, /no such column: etiqueta/, 'a mensagem crua continua disponível');
  // O aviso contra chutar a causa é parte da resposta.
  assert.match(tudo, /não chute a causa/);

  assert.doesNotMatch(await usar(env, 'crm_listar_erros', { onde: 'tela' }), /banco está atrás/);
  await assert.rejects(() => usar(env, 'crm_listar_erros', { onde: 'inventado' }), /onde/);
});

test('a tabela de erros não abre pela pesquisa livre', async () => {
  const env = ambiente();
  await assert.rejects(() => usar(env, 'crm_consultar_banco', { sql: 'SELECT * FROM erros' }), /liberad|permitid|tabela/i);
});

test('crm_ouvir_manitinha pede a avaliação só do que falta, mostra a reação e obedece a permissão', async () => {
  const env = { ...ambiente(), CRM_URL: 'https://crm.exemplo' }, b = env.CRM_DB.banco;
  const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
  b.exec('CREATE TABLE manitinha_pedidos (id TEXT, phone TEXT, do_dono INTEGER, anotacoes TEXT, mensagem_id TEXT); CREATE TABLE manitinha_escutas (pedido TEXT PRIMARY KEY, em TEXT, estado TEXT, nota TEXT, motivo TEXT)');
  const midia = JSON.stringify({ tipo: 'audio', seg: 2 });
  b.prepare("INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me, media, status) VALUES ('5592999990000', 1800000260, 'a1', '[áudio]', 1, ?, 5), ('5592988887777', 1800000900, 'a2', '[áudio]', 1, ?, 3)").run(midia, midia);
  b.prepare("INSERT INTO manitinha_pedidos VALUES (?, '5592999990000', 0, ?, 'a1'), (?, '5592988887777', 1, ?, 'a2')").run(A, JSON.stringify({ em_audio: 'Oi! Te explico.' }), B, JSON.stringify({ em_audio: 'Bom dia, Thi' }));
  b.prepare("INSERT INTO settings (key, value) VALUES ('manitinha_voz', ?)").run(JSON.stringify({ cliente: { jeito: 'Séria e meiga' }, personalidade: 'Carismática' }));
  const nota = JSON.stringify({ ouvido: 'Oi! Te esplico.', naturalidade: 8, clareza: 9, tom: 'meigo', ritmo: 'calmo', sotaque: 'do Brasil', problemas: [{ segundo: 1.4, o_que: 'engoliu o x' }], melhorar: ['mais pausa'] });
  const antes = globalThis.fetch, pedidos = [];
  globalThis.fetch = async (u, i) => {
    pedidos.push([String(u), JSON.parse(i.body).pedidos]);
    for (const p of JSON.parse(i.body).pedidos) b.prepare('INSERT OR REPLACE INTO manitinha_escutas VALUES (?, ?, ?, ?, ?)').run(p, 'x', p === A ? 'pronta' : 'erro', p === A ? nota : null, p === A ? null : 'o Google recusou (429)');
    return Response.json({ ok: true });
  };
  try {
    const r = await usar(env, 'crm_ouvir_manitinha', { com: 'clientes' });
    assert.deepEqual(pedidos, [['https://crm.exemplo/api/manitinha/escuta', [A]]]);
    for (const p of [/Para Um da Silva/, /Naturalidade 8\/10/, /aos 1 s, engoliu o x/, /Séria e meiga/, /Pode mandar o orçamento\?/, /Carismática/, /Você não ouve o som/, /7\.5 letras por segundo/]) assert.match(r, p);
    assert.doesNotMatch(r, /Bom dia, Thi/);
    const todos = await usar(env, 'crm_ouvir_manitinha');
    assert.deepEqual(pedidos.at(-1)[1], [B], 'o que já foi ouvido não é pago de novo');
    assert.match(todos, /não foi avaliado: o Google recusou \(429\)/);
    // CRM fora do ar: a lista sai do mesmo jeito.
    globalThis.fetch = async () => { throw new Error('fora'); };
    assert.match(await usar(env, 'crm_ouvir_manitinha', { com: 'dono' }), /Bom dia, Thi/);
    await assert.rejects(() => usar(env, 'crm_ouvir_manitinha', { audio: 'x' }), /id do áudio/);
  } finally { globalThis.fetch = antes; }
  env.DB.banco.prepare("INSERT INTO mcp_tool_blocked (tool) VALUES ('ler.crm.escuta')").run();
  await assert.rejects(() => conferirFerramenta(env, ALL_TOOLS.find(t => t.name === 'crm_ouvir_manitinha')), /desligou/);
});
