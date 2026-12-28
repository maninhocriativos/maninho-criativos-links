// O que o dono pede pelo WhatsApp: só ele, só a lista, e só com o "sim" escrito depois da prévia.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handleRpc } from '../workers/mcp/mcp.js';
import { ehSim, ehSimFalado } from '../workers/mcp/manitinha-dono.js';
import { ambiente as base, id as lanc, linhaDe } from './helpers-mcp-crm.js';

const FONE = '559290000001', CLI = '00000000-0000-4000-8000-0000000000c1';
const uuid = n => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;
const T0 = Math.floor(Date.now() / 1000);

function ambiente() {
  const env = base(), b = env.CRM_DB.banco;
  const ja = new Set(b.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(t => t.name));
  const cria = (nome, sql) => { if (!ja.has(nome)) b.exec(`CREATE TABLE ${nome} (${sql})`); };
  cria('manitinha_pedidos', 'id TEXT, phone TEXT, situacao TEXT, acao TEXT, texto TEXT, motivo TEXT, texto_em TEXT, ultima_ts INTEGER, do_dono INTEGER, anotacoes TEXT, mensagem_id TEXT, iniciativa TEXT, criado_em TEXT');
  cria('manitinha_aprendizados', "id TEXT PRIMARY KEY, pergunta TEXT, resposta TEXT, situacao TEXT, criado_em TEXT, atualizado_em TEXT");
  cria('reunioes', "id TEXT PRIMARY KEY, titulo TEXT, inicio TEXT, fim TEXT, phone TEXT, nome TEXT, item_id TEXT, situacao TEXT DEFAULT 'a_marcar', tentativas INTEGER DEFAULT 0, tentou_em TEXT, criado_em TEXT, atualizado_em TEXT");
  cria('manitinha_conversas', 'phone TEXT PRIMARY KEY, ligada INTEGER, ligada_em TEXT, esperando_dono INTEGER NOT NULL DEFAULT 0, motivo TEXT, passou_em TEXT, reativada_em TEXT');
  cria('secretaria_conversas', 'phone TEXT, resumo TEXT');
  cria('manitinha_leituras', 'phone TEXT, timestamp INTEGER, id TEXT, estado TEXT, texto TEXT, criado_em TEXT, PRIMARY KEY (phone, timestamp, id)');
  cria('manitinha_diario', 'id TEXT, tipo TEXT, texto TEXT, criado_em TEXT');
  cria('manitinha_memorias', 'id TEXT, phone TEXT, texto TEXT, criado_em TEXT');
  cria('manitinha_emocoes', 'phone TEXT, sentimento TEXT, intensidade INTEGER, motivo TEXT, em TEXT');
  cria('secretaria_itens', 'id TEXT, titulo TEXT, detalhe TEXT, quando TEXT, nome TEXT, situacao TEXT, phone TEXT');
  for (const [t, c] of [['whatsapp_messages', 'autor'], ['whatsapp_messages', 'quoted'], ['whatsapp_chats', 'apelido'], ['whatsapp_chats', 'arquivada'], ['integrations', 'provider'], ['integrations', 'principal']]) {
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
  for (const n of [1, 2, 9]) for (const [nome, args] of [['consultar', { consulta: 'clientes' }], ['ver_conversa', {}], ['preparar', LANCAR], ['decidir', { decisao: 'confirmar' }]]) {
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

test('contato vazio do cliente pode ser preenchido; o que já existe não muda', async () => {
  const c = ambiente(), so = campos => c.b.prepare('UPDATE clients SET phone = ?, whatsapp = ?, email = ? WHERE id = ?').run(...campos, CLI);
  const pode = async dados => !(await c.usar('preparar', 1, { acao: 'alterar_cliente', dados: { cliente_id: CLI, ...dados } })).erro;
  c.pedido(1, T0);
  so(['5592999990000', null, 'a@exemplo.com']);
  assert.deepEqual([await pode({ email: 'b@exemplo.com' }), await pode({ whatsapp: '92988887777' })], [false, false]);
  so(['5592999990000', null, null]);
  assert.deepEqual([await pode({ email: 'b@exemplo.com' }), await pode({ whatsapp: '92988887777' })], [true, false]);
  so([null, null, null]);
  assert.equal(await pode({ whatsapp: '92988887777' }), true);
  assert.equal(c.b.prepare('SELECT email FROM clients WHERE id = ?').get(CLI).email, null, 'sem o sim nada muda');
});

test('o que vale como sim', () => {
  for (const t of ['sim', 'Sim!', 'SIM 👍', 'pode', 'Pode mandar', 'confirmo', 'sim meu amor']) assert.equal(ehSim(t), true, t);
  for (const t of ['', 'não', 'sim?', 'acho que sim', 'pode não', 'ok', 'manda depois', 'sim e cobra o João', 'se ela disser sim manda']) assert.equal(ehSim(t), false, t);
});

test('sim falado: a primeira frase decide, e pedido de mudança não passa', () => {
  for (const t of ['Sim.', 'Sim, pode fazer, tá? Tem os dados dele na conversa, verifica lá.', 'Pode mandar, meu amor.', 'Oi Manitinha, pode fazer sim, obrigado!', 'Sim, pode fazer. Valeu!', 'Confirmo.']) assert.equal(ehSimFalado(t), true, t);
  for (const t of ['', null, 'Não.', 'Não, pode deixar.', 'Pode fazer?', 'Pode ser que ele pague amanhã.', 'Sim, ele pagou ontem.', 'Sim. Mas muda o valor.', 'Sim, pode fazer. Coloca 800 reais.', 'Sim. Espera, esse não.', 'Pode ver se ele pagou?', 'Acho que sim.', 'Beleza.', 'Pode fazer. Só que é outro cliente.']) assert.equal(ehSimFalado(t), false, String(t));
});

test('áudio do dono confirma a ação; sem transcrição ou com mudança, nada é feito', async () => {
  const audio = (c, ts, texto) => {
    c.fala(ts, '[áudio]', '{"tipo":"audio","mime":"audio/ogg"}');
    c.b.prepare('INSERT INTO manitinha_leituras (phone, timestamp, id, estado, texto) VALUES (?, ?, ?, ?, ?)').run(FONE, ts, `f${ts}[áudio]`, texto ? 'pronta' : 'falhou', texto);
    c.pedido(2, ts);
  };
  for (const [texto, feitos] of [['Sim, pode fazer, tá? Depois te conto.', 0], ['Sim, pode fazer, tá? Está tudo na conversa.', 1], ['Sim. Muda pra 80 reais.', 0], [null, 0]]) {
    const c = ambiente(); await mostrado(c); audio(c, T0 + 20, texto);
    const r = await c.usar('decidir', 2, { decisao: 'confirmar' });
    assert.equal(r.erro, !feitos, r.texto); assert.equal(lancados(c), feitos);
    if (!feitos) assert.match(r.texto, /prepare a mesma ação de novo/);
  }
});

// ── aprender, reuniao e iniciativa ──
import { horariosLivres } from '../workers/mcp/manitinha-extras.js';

const guarda = (c, k, v) => c.b.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(k, JSON.stringify(v));
// Daqui a tres dias, 15h em Manaus.
const DIA = new Date(Date.now() + 3 * 864e5 - 4 * 36e5).toISOString().slice(0, 10), TRES = `${DIA}T15:00`;

test('iniciativa: chega como assunto dela, aceita ficar quieta, e aprender so vale depois do sim', async () => {
  const c = ambiente(); c.pedido(1, T0);
  c.b.prepare('UPDATE manitinha_pedidos SET iniciativa = ?').run(JSON.stringify({ tipo: 'aprender', duvida_id: 'd1', pergunta: 'Fazem cardápio?' }));
  assert.equal(JSON.parse((await c.usar('ler_pedido', 1)).texto).iniciativa.duvida_id, 'd1');
  await c.usar('preparar', 1, { acao: 'aprender', dados: { pergunta: 'Fazem cardápio?', resposta: 'Sim, por orçamento', duvida_id: 'd1' } });
  await c.usar('responder', 1, { acao: 'responder', texto: 'Posso guardar?', motivo: '' });
  c.enviar(1, T0 + 10);
  assert.equal(c.b.prepare('SELECT COUNT(*) n FROM manitinha_aprendizados').get().n, 0);
  c.fala(T0 + 20, 'sim'); c.pedido(2, T0 + 20);
  assert.match((await c.usar('decidir', 2, { decisao: 'confirmar' })).texto, /^Feito/);
  c.pedido(3, T0 + 30, 0);
  const cliente = JSON.parse((await c.usar('ler_pedido', 3)).texto);
  assert.match(cliente.informacoes_da_empresa, /Fazem cardápio\? → Sim, por orçamento/);
  assert.equal(cliente.iniciativa ?? cliente.google_agenda ?? cliente.reunioes, undefined);

  const q = ambiente(); q.pedido(1, T0);
  assert.equal((await q.usar('responder', 1, { acao: 'ficar_quieta', texto: '', motivo: 'x' })).erro, true);
  q.b.exec("UPDATE manitinha_pedidos SET iniciativa = '{}'");
  assert.equal((await q.usar('responder', 1, { acao: 'ficar_quieta', texto: '', motivo: 'x' })).erro, false);
});

test('reuniao: precisa do Google, nao marca em cima de outra, e o link vai para quem pediu', async () => {
  const c = ambiente(); c.pedido(1, T0);
  const pedir = dados => c.usar('preparar', 1, { acao: 'marcar_reuniao', dados: { inicio: TRES, ...dados } });
  assert.match((await pedir({})).texto, /não está conectada/);
  guarda(c, 'google_conta', { em: 'x' });
  guarda(c, 'google_agenda', { em: new Date().toISOString(), eventos: [{ titulo: 'Dentista', inicio: `${DIA}T14:00:00.000Z`, fim: `${DIA}T15:00:00.000Z` }] });
  c.b.prepare("INSERT INTO secretaria_itens (id, titulo, situacao, phone, nome) VALUES ('s1', 'Reunião', 'sugerido', ?, 'Ana Lima')").run('559290000002');
  assert.match((await pedir({ inicio: `${DIA}T10:30` })).texto, /Dentista/);
  assert.equal((await pedir({ inicio: '2020-01-01T10:00' })).erro, true);
  assert.equal((await pedir({ sugestao_id: 's1', telefone: FONE })).erro, false);
  const { preview, payload } = c.acao();
  assert.match(preview, /Oi Ana! Sua reunião com a Maninho/);
  assert.equal(JSON.parse(payload).phone, '559290000002');
  assert.equal(c.b.prepare('SELECT COUNT(*) n FROM reunioes').get().n, 0);
  await c.usar('responder', 1, { acao: 'responder', texto: 'Marco?', motivo: '' }); c.enviar(1, T0 + 10);
  c.fala(T0 + 20, 'Sim'); c.pedido(2, T0 + 20);
  assert.match((await c.usar('decidir', 2, { decisao: 'confirmar' })).texto, /^Feito/);
  const r = c.b.prepare('SELECT * FROM reunioes').get();
  assert.deepEqual([r.situacao, r.item_id, r.inicio], ['a_marcar', 's1', new Date(`${TRES}:00-04:00`).toISOString()]);
  // Cliente ve so horario livre, nunca o que ocupa.
  c.pedido(3, T0 + 30, 0);
  const visto = (await c.usar('ler_pedido', 3)).texto;
  assert.ok(JSON.parse(visto).horarios_livres_para_reuniao.length);
  assert.doesNotMatch(visto, /Dentista/);
});

test('horarios livres: dia util, fora do almoco, sem o que ja esta ocupado', () => {
  const sexta = Date.parse('2027-01-08T12:00:00-04:00');
  const livres = horariosLivres([{ inicio: '2027-01-11T13:00:00Z', fim: '2027-01-11T14:00:00Z' }], sexta);
  assert.deepEqual(livres, ['2027-01-08T15:00', '2027-01-08T16:00', '2027-01-11T10:00', '2027-01-11T11:00', '2027-01-12T09:00', '2027-01-12T10:00']);
});

test('ver conversa: traz mensagens e imagens da pessoa pedida, e respeita a permissão', async () => {
  const c = ambiente(), OUTRA = '559290000777';
  c.pedido(1, T0);
  c.b.prepare('INSERT INTO whatsapp_chats (phone, name, last_ts) VALUES (?, ?, ?)').run(OUTRA, 'Bia', T0);
  c.b.prepare('INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me, media) VALUES (?, ?, ?, ?, 0, ?)').run(OUTRA, T0, 'IMG', '[imagem]', '{"tipo":"imagem","mime":"image/jpeg"}');
  c.env.CRM_ARQUIVOS = { get: async k => (k === `whatsapp/midia/${OUTRA}/${T0}-IMG` ? { size: 1, arrayBuffer: async () => new Uint8Array([4]).buffer } : null) };
  const pedir = () => handleRpc({ id: 1, method: 'tools/call', params: { name: 'manitinha_ver_conversa', arguments: { id: uuid(1), telefone: OUTRA } } }, c.env, { subject: 'dono' }, 'manitinha');
  const { content } = (await pedir()).result;
  assert.deepEqual(content.map(x => x.type), ['text', 'text', 'image']);
  const lido = JSON.parse(content[0].text);
  assert.deepEqual([lido.conversa_com, lido.mensagens[0].id_da_foto], ['Bia', 'IMG']);
  c.env.DB.banco.exec("INSERT INTO mcp_tool_blocked (tool, updated_by) VALUES ('ler.crm.conversas', 'x')");
  assert.equal((await pedir()).result.isError, true);
});

test('gerenciar o sistema: baixa, alteração e cancelamento só depois do sim', async () => {
  const hoje = new Date(Date.now() - 4 * 36e5).toISOString().slice(0, 10);
  const casos = [
    [{ acao: 'baixar_cobranca', dados: { id: lanc(1), data_pagamento: hoje, forma_pagamento: 'pix' } }, l => l.status === 'pago'],
    [{ acao: 'alterar_lancamento', dados: { id: lanc(1), cancelar: true } }, l => l.status === 'cancelado'],
    [{ acao: 'alterar_lancamento', dados: { id: lanc(1), descricao: 'Nome novo' } }, l => l.description === 'Nome novo'],
  ];
  for (const [acao, mudou] of casos) {
    const c = ambiente(); await mostrado(c, acao);
    assert.equal(mudou(linhaDe(c.env, 1)), false);
    c.fala(T0 + 20, 'sim'); c.pedido(2, T0 + 20);
    assert.match((await c.usar('decidir', 2, { decisao: 'confirmar' })).texto, /^Feito/);
    assert.equal(mudou(linhaDe(c.env, 1)), true);
  }
});

test('cada ação nova devolve prévia, sem gravar nada antes do sim', async () => {
  const hoje = new Date(Date.now() - 4 * 36e5).toISOString().slice(0, 10), c = ambiente(); c.pedido(1, T0);
  const DESP = '00000000-0000-4000-8000-0000000000d9';
  c.b.prepare("INSERT INTO transactions (id, type, description, amount, due_date, competence_date, status, recurrence) VALUES (?, 'saida', 'Internet', 100, '2026-12-10', '2026-12-10', 'pendente', 'monthly')").run(DESP);
  const foto = () => JSON.stringify(['transactions', 'receipts', 'categories', 'clients', 'whatsapp_schedule', 'settings'].map(t => c.b.prepare(`SELECT * FROM ${t}`).all()));
  const antes = foto();
  for (const [acao, dados, ver] of [
    ['baixar_despesa', { id: DESP, data_pagamento: hoje, forma_pagamento: 'pix' }, /Internet|100,00/], ['gerar_proxima', { id: DESP }, /10\/01\/2027/],
    ['cobranca_automatica', { cliente_id: CLI, ligar: true }, /ligada/], ['emitir_recibo', { cliente_id: CLI, servico: 'Logo', valor: 500, forma_pagamento: 'pix' }, /500,00/],
    ['categoria', { tipo: 'despesa', nome: 'Viagem' }, /Viagem/], ['ajustar_avisos', { dias_antes_contas: 5 }, /5/],
  ]) {
    const r = await c.usar('preparar', 1, { acao, dados });
    assert.equal(r.erro, false, `${acao}: ${r.texto}`);
    assert.match(c.acao().preview, ver, acao);
  }
  assert.equal(foto(), antes);
  for (const consulta of ['mensagens_programadas', 'recibos', 'cobranca_automatica', 'erros_do_sistema']) assert.equal((await c.usar('consultar', 1, { consulta })).erro, false, consulta);
});

test('contato já cadastrado e o número do dono não mudam por conversa; permissão desligada vale', async () => {
  const c = ambiente(); c.pedido(1, T0);
  for (const [acao, dados] of [['alterar_cliente', { cliente_id: CLI, whatsapp: '92988887777' }], ['alterar_cliente', { cliente_id: CLI, email: 'a@b.com' }], ['ajustar_avisos', { whatsapp_aviso: '92988887777' }]]) {
    assert.match((await c.usar('preparar', 1, { acao, dados })).texto, /tela do CRM/);
  }
  assert.equal(c.acao(), undefined);
  assert.equal((await c.usar('preparar', 1, { acao: 'alterar_cliente', dados: { cliente_id: CLI, observacoes: 'Prefere manhã' } })).erro, false);
  c.env.DB.banco.exec("INSERT INTO mcp_tool_blocked (tool, updated_by) VALUES ('crm.lancamento.alterar', 'x')");
  assert.match((await c.usar('preparar', 1, { acao: 'alterar_lancamento', dados: { id: lanc(1), cancelar: true } })).texto, /desligou/);
});

const UM = '5592999990000', OUTRA = '5592988887777';
const daConversa = (c, fone) => c.b.prepare('SELECT ligada, ligada_em, esperando_dono FROM manitinha_conversas WHERE phone = ?').get(fone);
async function confirmado(c, acao) { await mostrado(c, acao); c.fala(T0 + 20, 'sim'); c.pedido(2, T0 + 20); return c.usar('decidir', 2, { decisao: 'confirmar' }); }

test('travar conversa vale na hora, só naquela, e fica no histórico', async () => {
  const c = ambiente(); c.pedido(1, T0);
  c.b.prepare("INSERT INTO manitinha_conversas (phone, esperando_dono, motivo) VALUES (?, 1, 'Pedido')").run(UM);
  const r = await c.usar('preparar', 1, { acao: 'travar_conversa', dados: { telefone: UM } });
  assert.match(r.texto, /^Feito: .*travada/);
  assert.deepEqual([daConversa(c, UM).ligada, daConversa(c, UM).esperando_dono, daConversa(c, OUTRA)], [0, 0, undefined]);
  assert.deepEqual([c.acao().status, c.acao().auto_executed], ['executed', 1]);
  assert.match((await c.usar('consultar', 1, { consulta: 'configuracoes' })).texto, new RegExp(UM));
});

test('travar: cliente, iniciativa dela, permissão desligada, conversa do dono e número em dúvida são recusados', async () => {
  const TRAVAR = { acao: 'travar_conversa', dados: { telefone: UM } };
  const tenta = async (muda, dados = TRAVAR.dados, dono = 1) => { const c = ambiente(); c.pedido(1, T0, dono); muda(c); const r = await c.usar('preparar', 1, { acao: 'travar_conversa', dados }); assert.equal(r.erro, true, r.texto); assert.equal(c.b.prepare('SELECT COUNT(*) n FROM manitinha_conversas').get().n, 0); };
  await tenta(() => {}, TRAVAR.dados, 0);
  await tenta(c => c.b.exec("UPDATE manitinha_pedidos SET iniciativa = '{}'"));
  await tenta(c => c.env.DB.banco.exec("INSERT INTO mcp_tool_blocked (tool) VALUES ('crm.manitinha.conversa')"));
  await tenta(c => c.b.prepare('INSERT INTO whatsapp_chats (phone) VALUES (?)').run(FONE), { telefone: FONE });
  await tenta(c => c.b.exec("INSERT INTO whatsapp_chats (phone) VALUES ('5511999990000')"), { telefone: '99990000' });
});

test('liberar, configuração e permissão só mudam depois do sim', async () => {
  const c = ambiente(); c.b.prepare('INSERT INTO manitinha_conversas (phone, ligada) VALUES (?, 0)').run(UM);
  assert.match((await confirmado(c, { acao: 'liberar_conversa', dados: { telefone: UM } })).texto, /^Feito/);
  assert.equal(daConversa(c, UM).ligada, 1); assert.ok(daConversa(c, UM).ligada_em);

  const d = ambiente(); d.b.prepare("INSERT INTO settings (key, value) VALUES ('manitinha', ?)").run('{"ligada":true,"pausaMin":30,"sobrePrivado":"fica"}');
  const cfg = k => JSON.parse(d.b.prepare('SELECT value FROM settings WHERE key = ?').get(k).value);
  await mostrado(d, { acao: 'mudar_configuracao', dados: { configuracao: 'pausa_min', valor_novo: 60 } });
  assert.equal(cfg('manitinha').pausaMin, 30);
  d.fala(T0 + 20, 'sim'); d.pedido(2, T0 + 20);
  assert.match((await d.usar('decidir', 2, { decisao: 'confirmar' })).texto, /^Feito/);
  assert.deepEqual(cfg('manitinha'), { ligada: true, pausaMin: 60, sobrePrivado: 'fica' });

  const e = ambiente(); e.env.DB.banco.exec("INSERT INTO mcp_tool_blocked (tool) VALUES ('crm.recibo.criar')");
  assert.match((await confirmado(e, { acao: 'mudar_permissao', dados: { permissao: 'crm.recibo.criar', ligar: true } })).texto, /^Feito/);
  assert.equal(e.env.DB.banco.prepare('SELECT COUNT(*) n FROM mcp_tool_blocked').get().n, 0);
  assert.equal(e.env.DB.banco.prepare("SELECT mode FROM mcp_tool_policy WHERE tool = 'crm.recibo.criar'").get().mode, 'aprovacao');
});

test('o que fica na tela: código, Pix, telefones, religar geral e valores fora da faixa', async () => {
  const c = ambiente(); c.pedido(1, T0); c.b.prepare("INSERT INTO settings (key, value) VALUES ('manitinha', ?)").run('{"ligada":true}');
  for (const [acao, dados] of [
    ['mudar_permissao', { permissao: 'codigo.commit', ligar: false }], ['mudar_permissao', { permissao: 'nao.existe', ligar: true }],
    ['mudar_configuracao', { configuracao: 'pixKey', valor_novo: 'x' }], ['mudar_configuracao', { configuracao: 'expenseAlertPhone', valor_novo: '92988887777' }],
    ['mudar_configuracao', { configuracao: 'manitinha_ligada', valor_novo: true }], ['mudar_configuracao', { configuracao: 'multa', valor_novo: 50 }],
    ['mudar_configuracao', { configuracao: 'cobranca_automatica', valor_novo: true }], ['mudar_configuracao', { configuracao: 'horarios_dos_lembretes', valor_novo: ['17:00', '09:00', '13:00'] }],
  ]) assert.equal((await c.usar('preparar', 1, { acao, dados })).erro, true, JSON.stringify(dados));
  assert.equal(c.acao(), undefined);
});
