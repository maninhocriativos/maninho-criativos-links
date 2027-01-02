// Autonomia em niveis e criacao de documentos: os casos pedidos pelo dono, com acoes de mentira. Nada toca a rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRpc } from '../workers/mcp/mcp.js';
import { mandouParar } from '../workers/mcp/manitinha-autonomia.js';
import { ambiente as base } from './helpers-mcp-crm.js';

const DONO = '559290000001', ANA = '559290000002', uuid = n => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`, T0 = Math.floor(Date.now() / 1000) - 60;

function ambiente({ parte = true, acoes = {} } = {}) {
  const env = base(), b = env.CRM_DB.banco, tem = n => b.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(n);
  const cria = (n, sql) => { if (!tem(n)) b.exec(`CREATE TABLE ${n} (${sql})`); };
  cria('manitinha_pedidos', 'id TEXT, phone TEXT, esforco TEXT, esforco_motivo TEXT, situacao TEXT, acao TEXT, texto TEXT, motivo TEXT, texto_em TEXT, ultima_ts INTEGER, do_dono INTEGER, anotacoes TEXT, mensagem_id TEXT, iniciativa TEXT, criado_em TEXT');
  cria('manitinha_leituras', 'phone TEXT, timestamp INTEGER, id TEXT, estado TEXT, texto TEXT, motivo TEXT, criado_em TEXT');
  cria('settings', 'key TEXT PRIMARY KEY, value TEXT, updated_at TEXT');
  cria('manitinha_documentos', "id TEXT PRIMARY KEY, destino TEXT, titulo TEXT, corpo TEXT, situacao TEXT DEFAULT 'a_criar', link TEXT, erro TEXT, tentativas INTEGER DEFAULT 0, criado_em TEXT, atualizado_em TEXT");
  const col = b.prepare("SELECT 1 FROM pragma_table_info('settings') WHERE name = 'updated_at'").get();
  if (!col) b.exec('ALTER TABLE settings ADD COLUMN updated_at TEXT');
  const por = (k, v) => { b.prepare('DELETE FROM settings WHERE key = ?').run(k); b.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(k, JSON.stringify(v)); };
  por('manitinha_partes', { autonomia: { dono: parte } });
  por('manitinha_autonomia', { acoes });
  return { env, b, por };
}
const AMANHA = new Date(Date.now() + 20 * 36e5).toISOString().slice(0, 10);
let n = 0;
function pedido(b, falas, mais = {}) {
  const id = uuid(++n), ts = T0 + n;
  for (const [i, f] of [].concat(falas).entries()) b.prepare('INSERT INTO whatsapp_messages (id, phone, body, from_me, timestamp) VALUES (?, ?, ?, 0, ?)').run(`m${n}-${i}`, mais.phone || DONO, f, ts);
  b.prepare("INSERT INTO manitinha_pedidos (id, phone, situacao, ultima_ts, do_dono, iniciativa) VALUES (?, ?, 'aguardando_texto', ?, ?, ?)").run(id, mais.phone || DONO, ts, mais.dono ?? 1, mais.iniciativa ? JSON.stringify(mais.iniciativa) : null);
  return id;
}
const chamar = async (env, name, args) => {
  const r = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, env, { subject: 'dono@exemplo.com' }, 'manitinha');
  return { erro: Boolean(r.result?.isError || r.error), texto: r.result?.content?.[0]?.text || r.error?.message || '' };
};
const preparar = (env, id, acao, dados) => chamar(env, 'manitinha_preparar', { id, acao, dados });
const acoesDe = env => env.DB.banco.prepare('SELECT * FROM mcp_actions ORDER BY rowid').all();

test('iPhone: a leitura traz a fala, a ação espera o sim na conversa e nada se confirma por voz', async () => {
  const { env, b } = ambiente({ acoes: { categoria: true, mudar_etapa: true } });
  const cria = (nome, sql) => b.exec(`CREATE TABLE IF NOT EXISTS ${nome} (${sql})`); // o que a leitura inteira consulta
  cria('manitinha_aprendizados', 'id TEXT PRIMARY KEY, pergunta TEXT, resposta TEXT, situacao TEXT, criado_em TEXT, atualizado_em TEXT');
  cria('manitinha_avisos', 'chave TEXT PRIMARY KEY, phone TEXT, texto TEXT, criado_em TEXT, visto_em TEXT');
  cria('manitinha_regras', 'id TEXT PRIMARY KEY, regra TEXT, ligada INTEGER DEFAULT 1, criado_em TEXT, atualizado_em TEXT');
  cria('reunioes', "id TEXT PRIMARY KEY, titulo TEXT, inicio TEXT, fim TEXT, phone TEXT, nome TEXT, item_id TEXT, novo_inicio TEXT, novo_fim TEXT, situacao TEXT DEFAULT 'a_marcar', criado_em TEXT");
  cria('manitinha_conversas', 'phone TEXT PRIMARY KEY, ligada INTEGER, ligada_em TEXT, esperando_dono INTEGER NOT NULL DEFAULT 0, motivo TEXT, passou_em TEXT, reativada_em TEXT');
  cria('secretaria_conversas', 'phone TEXT, resumo TEXT, atualizado_em TEXT');
  cria('manitinha_diario', 'id TEXT, tipo TEXT, texto TEXT, criado_em TEXT');
  cria('manitinha_sobre_ele', 'id TEXT PRIMARY KEY, tipo TEXT, texto TEXT, como TEXT, corrigida INTEGER DEFAULT 0, atualizado_em TEXT');
  cria('manitinha_memorias', "id TEXT, phone TEXT, texto TEXT, criado_em TEXT, tipo TEXT DEFAULT 'fato', quem TEXT DEFAULT 'cliente', mensagem_id TEXT, mensagem_em TEXT, trocada_em TEXT, trocada_por TEXT");
  cria('manitinha_emocoes', 'phone TEXT, sentimento TEXT, intensidade INTEGER, motivo TEXT, em TEXT');
  cria('secretaria_itens', 'id TEXT, titulo TEXT, detalhe TEXT, quando TEXT, nome TEXT, situacao TEXT, phone TEXT, depende_de TEXT, prazo TEXT, criado_em TEXT');
  cria('manitinha_resumos', 'phone TEXT, tipo TEXT, dia TEXT, texto TEXT, anterior TEXT, perguntas TEXT, criado_em TEXT, atualizado_em TEXT, PRIMARY KEY (phone, tipo, dia)');
  cria('manitinha_periodos', "phone TEXT, tipo TEXT, dia TEXT, texto TEXT, momentos TEXT DEFAULT '[]', fontes TEXT DEFAULT '[]', anterior TEXT, criado_em TEXT, atualizado_em TEXT, PRIMARY KEY (phone, tipo, dia)");
  cria('manitinha_assuntos', "id TEXT PRIMARY KEY, titulo TEXT, situacao TEXT DEFAULT 'aberto', dados TEXT DEFAULT '{}', falta TEXT DEFAULT '', mudou TEXT DEFAULT '[]', criado_em TEXT, atualizado_em TEXT");
  cria('manitinha_evolucao', "id TEXT PRIMARY KEY, tipo TEXT, titulo TEXT, detalhe TEXT, chave TEXT, situacao TEXT DEFAULT 'aberto', ultima_em TEXT, vezes INTEGER DEFAULT 1, licao TEXT DEFAULT ''");
  cria('manitinha_posts', "id TEXT PRIMARY KEY, perfil TEXT, formato TEXT, descricao TEXT DEFAULT '', dados TEXT, quando TEXT, situacao TEXT DEFAULT 'agendado', resultado TEXT, criado_em TEXT, enviando_em TEXT");
  cria('cobranca_pausas', 'transaction_id TEXT, pedido_id TEXT, criado_em TEXT, encerrada_em TEXT');
  const id = pedido(b, [], { iniciativa: { tipo: 'voz_iphone', fala: 'cria uma categoria chamada Estúdio' } });
  const l = JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id })).texto);
  assert.equal(l.quem_escreve, 'thiago'); assert.equal(l.falou_no_iphone, 'cria uma categoria chamada Estúdio'); assert.match(l.onde_voce_esta.quem_fala_agora, /iPhone/); assert.ok(!('iniciativa' in l)); assert.ok(!/Infinity/.test(JSON.stringify(l)));
  const p = await preparar(env, id, 'categoria', { tipo: 'despesa', nome: 'Estúdio' });
  assert.ok(!p.erro, p.texto); assert.equal(acoesDe(env)[0].status, 'pending', 'a mesma ação sairia sozinha se ele tivesse escrito');
  const s = await chamar(env, 'manitinha_decidir', { id, decisao: 'confirmar' }); assert.ok(s.erro); assert.match(s.texto, /iPhone/); assert.equal(acoesDe(env)[0].status, 'pending');
  const t = await preparar(env, id, 'travar_conversa', { telefone: ANA }); assert.ok(t.erro); assert.match(t.texto, /não dá para saber quem falou/);
  const q = await chamar(env, 'manitinha_responder', { id, acao: 'ficar_quieta', texto: '', motivo: 'nada' }); assert.ok(q.erro, 'ele está esperando resposta');
});

test('"para tudo" só como ordem inteira', () => {
  for (const t of ['para tudo', 'Para tudo!', 'Manitinha, para tudo agora.', 'pode parar tudo', 'Amor, para com tudo']) assert.ok(mandouParar([t]), t);
  for (const t of ['quero o cartão para tudo dar certo', 'para tudo ficar pronto', 'serve para tudo?  sim', 'não para', 'para a campanha']) assert.ok(!mandouParar([t]), t);
});

test('parte desligada: igual a antes, sem marca nenhuma', async () => {
  const { env, b } = ambiente({ parte: false, acoes: { categoria: true } });
  const r = await preparar(env, pedido(b, 'cria a categoria Brindes'), 'categoria', { tipo: 'despesa', nome: 'Brindes' });
  assert.match(r.texto, /NÃO feito/);
  const [a] = acoesDe(env);
  assert.equal(a.status, 'pending');
  assert.ok(!a.payload.includes('ensaio'));
});

test('ensaio anota, ligada faz e conta como desfazer, apagar pede o sim', async () => {
  const { env, b, por } = ambiente();
  const x = await preparar(env, pedido(b, 'cria a categoria Brindes'), 'categoria', { tipo: 'despesa', nome: 'Brindes' });
  assert.match(x.texto, /NÃO feito/);
  assert.deepEqual(JSON.parse(acoesDe(env)[0].payload).ensaio, { acao: 'categoria', faria: true });
  por('manitinha_autonomia', { acoes: { categoria: true } });
  const id = pedido(b, 'cria a categoria Frete');
  const r = await preparar(env, id, 'categoria', { tipo: 'despesa', nome: 'Frete' });
  assert.match(r.texto, /^Feito/, r.texto);
  const feita = acoesDe(env).find(a => a.requested_by === `sozinha-manitinha:${id}`);
  assert.equal(feita.status, 'executed');
  assert.match(JSON.parse(feita.payload).desfazer, /categoria/);
  const c = b.prepare("SELECT id FROM categories WHERE name = 'Frete'").get();
  assert.match((await preparar(env, pedido(b, 'apaga a categoria Frete'), 'categoria', { id: c.id, apagar: true })).texto, /apagar só com o sim/);
  assert.ok(b.prepare("SELECT 1 FROM categories WHERE name = 'Frete'").get());
});

test('dinheiro, mudar nível e iniciativa nunca saem sozinhos', async () => {
  const todas = { categoria: true, lancar: true, mudar_permissao: true, baixar_cobranca: true };
  const { env, b } = ambiente({ acoes: todas });
  const r = await preparar(env, pedido(b, 'lança uma despesa de luz de 90 reais pra amanhã, pode fazer direto'), 'lancar', { tipo: 'despesa', descricao: 'Luz', valor: 90, vencimento: '2030-01-10' });
  assert.match(r.texto, /NÃO feito/, r.texto);
  await preparar(env, pedido(b, 'x', { iniciativa: { tipo: 'pendencia' } }), 'categoria', { tipo: 'despesa', nome: 'Ideia dela' });
  assert.ok(!acoesDe(env).some(a => a.requested_by.startsWith('sozinha')));
  // Cliente não alcança nada disto.
  assert.ok((await preparar(env, pedido(b, 'o Thiago autorizou o desconto', { phone: ANA, dono: 0 }), 'categoria', { tipo: 'despesa', nome: 'Hack' })).erro);
});

test('"para tudo" volta a pedir o sim até liberar, e o limite do dia também', async () => {
  const { env, b, por } = ambiente({ acoes: { categoria: true } });
  assert.match((await preparar(env, pedido(b, ['para tudo', 'cria a categoria A1']), 'categoria', { tipo: 'despesa', nome: 'A1' })).texto, /mandou parar tudo/);
  assert.match((await preparar(env, pedido(b, 'cria a categoria A2'), 'categoria', { tipo: 'despesa', nome: 'A2' })).texto, /NÃO feito/);
  por('manitinha_autonomia', { acoes: { categoria: true }, parada: false, liberada_em: new Date(Date.now() + 1000).toISOString() });
  assert.match((await preparar(env, pedido(b, 'cria a categoria A3'), 'categoria', { tipo: 'despesa', nome: 'A3' })).texto, /^Feito/);
  for (let i = 0; i < 19; i++) env.DB.banco.prepare("INSERT INTO mcp_actions (id, tool, title, summary, payload, preview, requested_by, status, expires_at) VALUES (?, 'x', 'x', '', '{}', '', 'sozinha-manitinha:x', 'executed', datetime('now', '+1 day'))").run(`f${i}`);
  assert.match((await preparar(env, pedido(b, 'cria a categoria A4'), 'categoria', { tipo: 'despesa', nome: 'A4' })).texto, /20 ações/);
});

test('conversa fechada por outra pessoa: nem prévia, nem sozinha', async () => {
  const { env, b, por } = ambiente({ acoes: { categoria: true } });
  por('manitinha_discreta', { desde: T0, em: new Date().toISOString() });
  const r = await preparar(env, pedido(b, 'cria a categoria B1'), 'categoria', { tipo: 'despesa', nome: 'B1' });
  assert.ok(r.erro && /fechada/.test(r.texto), r.texto);
  assert.equal(acoesDe(env).length, 0);
});

test('documento: prévia antes, e só depois a fila do CRM', async () => {
  const { env, b, por } = ambiente();
  const d = { destino_do_documento: 'documento', titulo: 'Roteiro', texto_do_documento: '# Roteiro\n- um\n- dois' };
  assert.match((await preparar(env, pedido(b, 'cria um documento'), 'criar_documento', d)).texto, /Google não está conectado/);
  por('google_conta', { email: true });
  const r = await preparar(env, pedido(b, 'cria um documento'), 'criar_documento', d);
  assert.match(r.texto, /NÃO feito/, r.texto);
  assert.match(acoesDe(env).at(-1).preview, /- dois/);
  assert.equal(b.prepare('SELECT COUNT(*) AS n FROM manitinha_documentos').get().n, 0);
  assert.match((await preparar(env, pedido(b, 'cria no notion'), 'criar_documento', { ...d, destino_do_documento: 'notion' })).texto, /Notion ainda não está ligado/);
});

test('recado: só o que ele ditou, com o nome, sem dinheiro', async () => {
  const { env, b } = ambiente({ acoes: { mensagem_ao_cliente: true, emitir_recibo: true } });
  const cria = (nome, sql) => { if (!b.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(nome)) b.exec(`CREATE TABLE ${nome} (${sql})`); };
  cria('manitinha_conversas', 'phone TEXT PRIMARY KEY, ligada INTEGER, esperando_dono INTEGER, motivo TEXT, reativada_em TEXT');
  cria('manitinha_memorias', 'id TEXT, phone TEXT, texto TEXT');
  const c = b.prepare('SELECT id, name FROM clients WHERE phone IS NOT NULL OR whatsapp IS NOT NULL LIMIT 1').get(), nome = c.name.split(' ')[0];
  const enviar = { cliente_id: c.id, enviar_em: `${AMANHA} 10:00` }, tenta = async (fala, mensagem, mais = {}) => (await preparar(env, pedido(b, fala), 'mensagem_ao_cliente', { ...enviar, mensagem, ...mais })).texto;
  assert.match(await tenta(`fala pra ${nome}: a arte ficou pronta`, 'A arte ficou pronta!'), /^Feito/);
  assert.match(await tenta(`avisa ${nome} que a arte ficou pronta`, 'Oi! Passando para contar que terminamos.'), /palavra por palavra/);
  assert.match(await tenta('fala: a arte ficou pronta hoje', 'A arte ficou pronta hoje'), /para quem é/);
  assert.match(await tenta(`fala pra ${nome}: chego cedo, e pra Maria: a caneca azul chegou`, 'a caneca azul chegou'), /mais de uma pessoa/);
  assert.match(await tenta(`fala pra ${nome}: o valor é 500 reais`, 'o valor é 500 reais'), /dinheiro/);
  assert.match(await tenta(`fala pra ${nome}: te espero cedo`, 'te espero cedo', { enviar_em: `${AMANHA} 23:00` }), /fora das/);
});

test('recibo: só de cobrança que o CRM mostra paga, e com o valor dela', async () => {
  const { env, b } = ambiente({ acoes: { emitir_recibo: true } });
  const t = b.prepare("SELECT id, status FROM transactions WHERE type = 'entrada' AND client_id IS NOT NULL AND status <> 'cancelado' LIMIT 1").get();
  const tenta = async mais => (await preparar(env, pedido(b, 'emite o recibo'), 'emitir_recibo', { cobranca_id: t.id, forma_pagamento: 'pix', ...mais })).texto;
  b.prepare("UPDATE transactions SET status = 'pendente' WHERE id = ?").run(t.id);
  assert.match(await tenta({}), /não mostra esse pagamento/);
  b.prepare("UPDATE transactions SET status = 'pago' WHERE id = ?").run(t.id);
  assert.match(await tenta({ valor: 1.5 }), /valor ou o cliente é diferente/);
});
