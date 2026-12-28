// O que o dono pede pelo WhatsApp: só ele, só a lista, e só com o "sim" escrito depois da prévia.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handleRpc } from '../workers/mcp/mcp.js';
import { ehSim } from '../workers/mcp/manitinha-dono.js';
import { ambiente as base, id as lanc, linhaDe } from './helpers-mcp-crm.js';

const FONE = '559290000001', CLI = '00000000-0000-4000-8000-0000000000c1';
const uuid = n => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;
const T0 = Math.floor(Date.now() / 1000);

function ambiente() {
  const env = base(), b = env.CRM_DB.banco;
  const ja = new Set(b.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(t => t.name));
  const cria = (nome, sql) => { if (!ja.has(nome)) b.exec(`CREATE TABLE ${nome} (${sql})`); };
  cria('manitinha_pedidos', 'id TEXT, phone TEXT, situacao TEXT, acao TEXT, texto TEXT, motivo TEXT, texto_em TEXT, ultima_ts INTEGER, do_dono INTEGER, anotacoes TEXT, mensagem_id TEXT');
  cria('manitinha_conversas', 'phone TEXT, esperando_dono INTEGER, motivo TEXT, passou_em TEXT');
  cria('manitinha_leituras', 'phone TEXT, timestamp INTEGER, id TEXT, estado TEXT, texto TEXT');
  cria('manitinha_memorias', 'id TEXT, phone TEXT, texto TEXT, criado_em TEXT');
  cria('manitinha_emocoes', 'phone TEXT, sentimento TEXT, intensidade INTEGER, motivo TEXT, em TEXT');
  cria('secretaria_itens', 'id TEXT, titulo TEXT, detalhe TEXT, quando TEXT, nome TEXT, situacao TEXT, phone TEXT');
  for (const [t, c] of [['whatsapp_messages', 'autor'], ['whatsapp_messages', 'quoted'], ['whatsapp_chats', 'apelido']]) {
    if (!b.prepare(`SELECT 1 FROM pragma_table_info('${t}') WHERE name = ?`).get(c)) b.exec(`ALTER TABLE ${t} ADD COLUMN ${c} TEXT`);
  }
  const pedido = (n, ts, dono = 1) => b.prepare("INSERT INTO manitinha_pedidos (id, phone, situacao, ultima_ts, do_dono) VALUES (?, ?, 'aguardando_texto', ?, ?)").run(uuid(n), FONE, ts, dono);
  const fala = (ts, body, media = null) => b.prepare('INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me, media) VALUES (?, ?, ?, ?, 0, ?)').run(FONE, ts, `f${ts}${body}`, body, media);
  const enviar = (n, ts) => {
    b.prepare("UPDATE manitinha_pedidos SET situacao = 'enviada', mensagem_id = ? WHERE id = ?").run(`eco${n}`, uuid(n));
    b.prepare('INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me) VALUES (?, ?, ?, ?, 1)').run(FONE, ts, `eco${n}`, 'dela');
  };
  const usar = async (nome, n, args = {}) => {
    const { result } = await handleRpc({ id: 1, method: 'tools/call', params: { name: `manitinha_${nome}`, arguments: { id: uuid(n), ...args } } }, env, { subject: 'dono' }, 'manitinha');
    return { erro: Boolean(result.isError), texto: result.content[0].text };
  };
  const acao = () => env.DB.banco.prepare('SELECT * FROM mcp_actions ORDER BY rowid DESC').get();
  return { env, b, pedido, fala, enviar, usar, acao };
}
const LANCAR = { acao: 'lancar', dados: { tipo: 'despesa', descricao: 'Tinta', valor: 90, vencimento: '2027-01-10' } };
const lancados = c => c.b.prepare("SELECT COUNT(*) n FROM transactions WHERE description = 'Tinta'").get().n;
async function mostrado(c, acao = LANCAR) {
  c.pedido(1, T0);
  const r = await c.usar('preparar', 1, acao);
  assert.equal(r.erro, false, r.texto);
  await c.usar('responder', 1, { acao: 'responder', texto: 'Olha só', motivo: '' });
  c.enviar(1, T0 + 10);
}

test('pedido de cliente, encerrado ou inexistente não alcança nada do CRM', async () => {
  const c = ambiente();
  c.pedido(1, T0, 0); c.pedido(2, T0); c.enviar(2, T0);
  for (const n of [1, 2, 9]) for (const [nome, args] of [['consultar', { consulta: 'clientes' }], ['preparar', LANCAR], ['decidir', { decisao: 'confirmar' }]]) {
    const r = await c.usar(nome, n, args);
    assert.equal(r.erro, true, `${nome} ${n}`);
    assert.doesNotMatch(r.texto, /Cliente \\\| Um/);
  }
  assert.equal(c.acao(), undefined);
});

test('consultas: lista fechada e permissões do CRM valem', async () => {
  const c = ambiente(); c.pedido(1, T0);
  for (const consulta of ['resumo_do_mes', 'atrasados', 'cobrancas', 'despesas', 'orcamentos', 'clientes', 'categorias', 'conversas', 'esperando_voce']) {
    const r = await c.usar('consultar', 1, { consulta });
    assert.equal(r.erro, false, `${consulta}: ${r.texto}`);
  }
  assert.equal((await c.usar('consultar', 1, { consulta: 'crm_consultar_banco' })).erro, true);
  c.env.DB.banco.exec("INSERT INTO mcp_tool_blocked (tool) VALUES ('ler.crm.clientes')");
  assert.match((await c.usar('consultar', 1, { consulta: 'clientes' })).texto, /desligou/);
});

test('ação: mostra a prévia do servidor, espera o sim e executa uma vez', async () => {
  const c = ambiente();
  // Nem com a ação em "direto" ela sai sem o sim.
  c.env.DB.banco.exec("INSERT INTO mcp_tool_policy (tool, mode) VALUES ('crm.lancamento.criar', 'automatico')");
  await mostrado(c);
  const enviado = c.b.prepare('SELECT texto FROM manitinha_pedidos').get().texto;
  assert.match(enviado, /^Olha só[\s\S]*Tinta[\s\S]*só \*sim\* ou \*não\*/);
  assert.deepEqual([lancados(c), c.acao().status], [0, 'pending']);
  c.fala(T0 + 20, 'Sim, meu amor!'); c.pedido(2, T0 + 20);
  assert.match(JSON.parse((await c.usar('ler_pedido', 2)).texto).acao_pendente.previa, /Tinta/);
  const r = await c.usar('decidir', 2, { decisao: 'confirmar' });
  assert.match(r.texto, /^Feito/);
  assert.equal(lancados(c), 1);
  assert.equal((await c.usar('decidir', 2, { decisao: 'confirmar' })).erro, true);
  assert.equal(lancados(c), 1);
});

test('sem o sim escrito nada sai: mesmo pedido, outra resposta, áudio, prévia não enviada, prazo', async () => {
  const mesmo = ambiente(); mesmo.fala(T0, 'sim'); mesmo.pedido(1, T0);
  await mesmo.usar('preparar', 1, LANCAR);
  assert.equal((await mesmo.usar('decidir', 1, { decisao: 'confirmar' })).erro, true);
  assert.equal(lancados(mesmo), 0);

  const casos = [
    c => c.fala(T0 + 20, 'não'), c => c.fala(T0 + 20, 'sim, mas muda o valor'),
    c => c.fala(T0 + 20, '[áudio]', '{"tipo":"audio"}'), c => { c.fala(T0 + 20, 'sim'); c.fala(T0 + 21, 'espera'); },
    c => c.fala(T0 + 5, 'sim'), () => {}, c => { c.fala(T0 + 20, 'sim'); c.b.exec("UPDATE manitinha_pedidos SET situacao = 'erro'"); },
    c => { c.fala(T0 + 20, 'sim'); c.b.exec("UPDATE manitinha_pedidos SET texto = 'Não consegui salvar'"); },
    c => { c.fala(T0 + 20, 'sim'); c.env.DB.banco.exec("UPDATE mcp_actions SET created_at = datetime('now', '-31 minutes')"); },
  ];
  for (const [i, prepara] of casos.entries()) {
    const c = ambiente(); await mostrado(c); prepara(c); c.pedido(2, T0 + 30);
    assert.equal((await c.usar('decidir', 2, { decisao: 'confirmar' })).erro, true, `caso ${i}`);
    assert.equal(lancados(c), 0, `caso ${i}`);
  }
});

test('cancelar, trocar por outra e ações fora da lista', async () => {
  const c = ambiente(); await mostrado(c); c.pedido(2, T0 + 30);
  assert.equal((await c.usar('decidir', 2, { decisao: 'cancelar' })).erro, false);
  assert.equal(c.acao().status, 'rejected');
  await c.usar('preparar', 2, LANCAR);
  await c.usar('preparar', 2, { acao: 'mudar_etapa', dados: { cliente_id: CLI, etapa: 'em produção' } });
  assert.equal(c.env.DB.banco.prepare("SELECT COUNT(*) n FROM mcp_actions WHERE status = 'pending'").get().n, 1);
  for (const acao of ['deploy.publicar', 'codigo.commit', 'apagar', 'crm.recibo.criar']) assert.equal((await c.usar('preparar', 2, { acao, dados: {} })).erro, true);
});

test('cobrar e mandar mensagem só entram na fila depois do sim; cadastro nunca altera um existente', async () => {
  const fila = c => c.b.prepare('SELECT COUNT(*) n FROM whatsapp_schedule').get().n;
  for (const acao of [{ acao: 'mensagem_ao_cliente', dados: { cliente_id: CLI, mensagem: 'Seu logo ficou pronto' } }, { acao: 'cobrar_no_whatsapp', dados: { id: lanc(1) } }]) {
    const c = ambiente(), antes = fila(c);
    await mostrado(c, acao);
    assert.equal(fila(c), antes);
    c.fala(T0 + 20, 'pode mandar'); c.pedido(2, T0 + 20);
    const r = await c.usar('decidir', 2, { decisao: 'confirmar' });
    assert.match(r.texto, /^Feito/);
    assert.equal(fila(c), antes + 1);
    assert.equal(linhaDe(c.env, 1).status, 'pendente');
  }
  const c = ambiente(); c.pedido(1, T0);
  await c.usar('preparar', 1, { acao: 'cadastrar_cliente', dados: { id: CLI, nome: 'Bia', whatsapp: '92988887777' } });
  assert.notEqual(JSON.parse(c.acao().payload).id, CLI);
});

test('o que vale como sim', () => {
  for (const t of ['sim', 'Sim!', 'SIM 👍', 'pode', 'Pode mandar', 'confirmo', 'sim meu amor']) assert.equal(ehSim(t), true, t);
  for (const t of ['', 'não', 'sim?', 'acho que sim', 'pode não', 'ok', 'manda depois', 'sim e cobra o João', 'se ela disser sim manda']) assert.equal(ehSim(t), false, t);
});
